import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { getDb } from '../firebase/initFirebase';
import { requirePermission } from './shared/requirePermission';
import { PERMISSION_AUTOMATION_MANAGE, PERMISSION_EXTENSIONS_MANAGE } from '../../domain/schema/access';
import {
  INSTALL_EXTENSION_TIMEOUT_SECONDS,
  installExtension as runInstall,
  type InstallExtensionDeps,
  type InstallExtensionInput,
} from '../../domain/usecases/plugins/installExtension';
import { DependencyRangeRefusal } from '../../domain/usecases/plugins/crossExtensionRefs';
import { validatePluginPackage } from '../../sdk/validate';
import { transpileScriptSource } from '../../domain/services/scriptSource';
import { LocalizedError } from '../../domain/errors/LocalizedError';
import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import { INSTALLED_EXTENSION_SOURCES, type InstalledExtensionSource } from '../../domain/entities/InstalledExtension';
import { adminArtifactDeps } from '../../data/repositories/extensionInstall/AdminArtifactRepositories';
import {
  AdminExtensionHistoryRepository,
  AdminExtensionMigrationRepository,
  AdminInstalledExtensionRepository,
} from '../../data/repositories/extensionInstall/AdminExtensionRecordRepositories';
import { ScriptParamsRefusal, runTenantScript } from '../workflow/sandbox/runTenantScript';

interface InstallExtensionRequest {
  tenantId?: unknown;
  input?: unknown;
  acceptDependencyRanges?: unknown;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * O pedido lido com desconfiança: quem chama pode não ser a tela. A forma do PACOTE é cobrada adiante,
 * por `validatePluginPackage`; aqui só o envelope.
 */
const inputOf = (raw: unknown): InstallExtensionInput => {
  const data = (raw ?? {}) as Record<string, unknown>;
  const pkg = data.package as MarketplacePlugin | undefined;
  if (!pkg || typeof pkg !== 'object' || typeof pkg.manifest?.id !== 'string') {
    throw new HttpsError('invalid-argument', '@core.automation/handler.params.missing');
  }
  const source = (INSTALLED_EXTENSION_SOURCES as readonly unknown[]).includes(data.source)
    ? data.source as InstalledExtensionSource
    : 'private';
  return {
    package: pkg,
    source,
    version: text(data.version) || pkg.manifest.version,
    authorId: text(data.authorId),
    authorName: text(data.authorName),
    authorPhotoURL: typeof data.authorPhotoURL === 'string' ? data.authorPhotoURL : null,
  };
};

const depsFor = (tenantId: string, request: CallableRequest<unknown>): InstallExtensionDeps => {
  const db = getDb();
  return {
    artifacts: adminArtifactDeps(db),
    installed: new AdminInstalledExtensionRepository(db),
    history: new AdminExtensionHistoryRepository(db),
    migrations: {
      transpile: transpileScriptSource,
      /**
       * A migração é CÓDIGO que lê e grava como automação, e por isso pede o que a callable `runScript`
       * sempre pediu à tela que a mandava: `automation.manage`. Cobrada na hora de rodar, e não na
       * entrada, porque a imensa maioria das instalações não migra nada (GHSA-r7pr-g57x-rgcp).
       */
      run: async (compiledJs, providedParams) => {
        const permissions = await requirePermission(tenantId, request.auth!, PERMISSION_AUTOMATION_MANAGE);
        return runTenantScript({
          tenantId,
          userId: request.auth!.uid,
          permissions,
          compiledJs,
          inputParams: [],
          providedParams,
        });
      },
      repository: new AdminExtensionMigrationRepository(db),
    },
    newRunId: () => crypto.randomUUID(),
    now: () => new Date(),
  };
};

/**
 * A porta do servidor para aplicar um pacote (#59): a mesma `installExtension` que a tela usava,
 * agora com repositórios do Admin SDK. Recusa como a tela recusava — a mesma mensagem, os mesmos
 * parâmetros —, e a recusa de faixa volta em `details.issues`, que o front transforma de novo na
 * pergunta de consentimento.
 *
 * Pede `extensions.manage`, a permissão que as regras do Firestore já cobravam de quem gravava estes
 * artefatos pelo navegador: a porta nova não amplia o que ninguém podia fazer.
 */
export const installExtension = onCall(
  { region: 'southamerica-east1', cors: true, timeoutSeconds: INSTALL_EXTENSION_TIMEOUT_SECONDS, memory: '512MiB' },
  async (request): Promise<{ id: string; version: string }> => {
    if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    const data = (request.data ?? {}) as InstallExtensionRequest;
    const tenantId = text(data.tenantId);
    if (!tenantId) throw new HttpsError('invalid-argument', '@core.automation/handler.tenant.missing');

    await requirePermission(tenantId, request.auth, PERMISSION_EXTENSIONS_MANAGE);
    const input = inputOf(data.input);

    const [issue] = validatePluginPackage(input.package);
    if (issue) throw new HttpsError('invalid-argument', issue.message, issue.messageParams ?? {});

    const identity = await getDI().getUserProfileLookupService().resolveIdentity(request.auth.uid);
    try {
      const record = await runInstall(depsFor(tenantId, request), {
        tenantId,
        actor: { userId: request.auth.uid, name: identity.name },
        input,
        options: { acceptDependencyRanges: data.acceptDependencyRanges === true },
      });
      return { id: record.id, version: record.installedVersion };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      if (error instanceof DependencyRangeRefusal) {
        throw new HttpsError('failed-precondition', error.message, { issues: error.issues });
      }
      if (error instanceof ScriptParamsRefusal) {
        throw new HttpsError('invalid-argument', error.message, error.messageParams);
      }
      if (error instanceof LocalizedError) {
        throw new HttpsError('failed-precondition', error.message, error.messageParams ?? {});
      }
      logger.error(`[installExtension] ${tenantId}/${input.package.manifest.id}: ${error instanceof Error ? error.message : String(error)}`, {
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw new HttpsError('internal', '@core.marketplace/install.failed');
    }
  },
);
