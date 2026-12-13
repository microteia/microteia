import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { getDb } from '../firebase/initFirebase';
import {
  DEFAULT_EXTENSIONS_ONBOARDING_DOC,
  EXTENSION_ONBOARDING_COLLECTION,
  defaultExtensionsOnboardingOf,
  onboardingLockHeld,
} from '../../domain/schema/plugin/defaultExtensions';
import { INSTALL_EXTENSION_TIMEOUT_SECONDS } from '../../domain/usecases/plugins/installExtension';
import {
  installNextDefaultExtension,
  type DefaultExtensionsInstallDeps,
} from '../../domain/usecases/plugins/installDefaultExtension';
import {
  AdminDefaultExtensionsOnboardingRepository,
  readDefaultCatalogPackage,
} from '../../data/repositories/extensionInstall/AdminDefaultExtensionsOnboardingRepository';
import { extensionInstallDeps } from '../extensions/extensionInstallDeps';
import { builtinExtensionPackage } from '../extensions/builtinExtensions';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const defaultsDeps = (tenantId: string, ownerId: string): DefaultExtensionsInstallDeps => {
  const db = getDb();
  return {
    /**
     * A migração que roda código pede, pela tela, `automation.manage`. Aqui quem responde é o dono, que
     * dentro do próprio escritório pode tudo; e o teto do plano nunca valeu para as padrão — era o que a
     * janela da #28 garantia quando a instalação morava no navegador.
     */
    install: extensionInstallDeps(tenantId, ownerId, async () => ['*']),
    onboarding: new AdminDefaultExtensionsOnboardingRepository(db),
    catalogPackage: (id) => readDefaultCatalogPackage(db, id),
    builtinPackage: builtinExtensionPackage,
    owner: async () => {
      const identity = await getDI().getUserProfileLookupService().resolveIdentity(ownerId);
      return { userId: ownerId, name: identity.name };
    },
    logger: { error: (message) => logger.error(message) },
  };
};

/**
 * Instala as extensões padrão do escritório novo no SERVIDOR (#59, fase 3), uma por disparo.
 *
 * A lista nasce com o escritório (`StageOfficeDefaultsUseCase`), e a criação dela é o primeiro disparo.
 * Cada passo trava a primeira da lista, instala e a tira — e essa gravação é o disparo seguinte. A
 * gravação da própria trava também dispara, e o passo que ela acorda encontra a trava e sai.
 *
 * Sem `retry`: uma falha da instalação já é tratada no passo (a extensão sai com o motivo), e o que
 * sobra é queda no meio — a trava vence em `ONBOARDING_LOCK_STALE_MS`, e o portão de quem entra
 * retoma (`startDefaultExtensionsOnboarding`). Repetir o evento às cegas instalaria em paralelo.
 */
export const installDefaultExtensions = onDocumentWritten(
  {
    document: `tenants/{tenantId}/${EXTENSION_ONBOARDING_COLLECTION}/${DEFAULT_EXTENSIONS_ONBOARDING_DOC}`,
    region: 'southamerica-east1',
    timeoutSeconds: INSTALL_EXTENSION_TIMEOUT_SECONDS,
    memory: '512MiB',
    ...EVENT_TRIGGER_CPU,
  },
  async (event) => {
    const after = event.data?.after;
    if (!after?.exists) return;
    const onboarding = defaultExtensionsOnboardingOf(after.data());
    // A leitura do evento poupa a transação nos disparos que não têm o que fazer — a maioria deles.
    if (onboarding.pending.length === 0 || onboardingLockHeld(onboarding, Date.now())) return;

    const { tenantId } = event.params;
    const tenant = await getDI().getTenantRepository().getById(tenantId);
    // Nem instala num escritório em exclusão (#121): a extensão recriaria documentos dentro dele.
    if (!tenant || await isOrganizationGone(tenantId)) return;
    const outcome = await installNextDefaultExtension(defaultsDeps(tenantId, tenant.ownerId), tenantId, event.id);
    if (outcome !== 'idle') logger.info(`[defaultExtensions] ${tenantId}: ${outcome}`);
  },
);
