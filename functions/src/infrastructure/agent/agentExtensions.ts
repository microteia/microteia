import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { PERMISSION_AUTOMATION_MANAGE } from '../../domain/schema/access';
import { grants } from '../../domain/schema/access/memberPermissions';
import { INSTALL_BATCH_MAX_PACKAGES } from '../../domain/schema/plugin/installBatch';
import type { InstallExtensionInput } from '../../domain/usecases/plugins/installExtension';
import { installExtensionBatch } from '../../domain/usecases/plugins/installExtensionBatch';
import { LocalizedError } from '../../domain/errors/LocalizedError';
import { validatePluginPackage } from '../../sdk/validate';
import { identifyActor } from '../workflow/identifyActor';
import { extensionInstallDeps } from '../extensions/extensionInstallDeps';
import { getDb } from '../firebase/initFirebase';
import { AdminPrivateSourceRepository } from '../../data/repositories/extensionInstall/AdminExtensionRecordRepositories';
import type { AgentSession } from './authenticateAgent';
import { agentText } from './agentMessages';

export type AgentInstallOutcome =
  | { ok: true; value: unknown }
  | { ok: false; error: string; params?: Record<string, string> };

const isPackage = (value: unknown): value is MarketplacePlugin =>
  typeof value === 'object' && value !== null
  && typeof (value as MarketplacePlugin).manifest === 'object' && (value as MarketplacePlugin).manifest !== null
  && typeof (value as MarketplacePlugin).manifest.id === 'string' && (value as MarketplacePlugin).manifest.id !== ''
  && typeof (value as MarketplacePlugin).manifest.version === 'string';

/**
 * `install_extension` (#59, fase 2): o lote de pacotes de um CI, pela mesma porta da tela.
 *
 * **A origem é fixada aqui, e não lida de quem chama.** `public` e `builtin` dispensam a revisão de
 * código; um token que pudesse declará-las instalaria código que roda sem ninguém olhar. Todo pacote que
 * entra por aqui é `private` — a view fica inerte até um administrador confiar no autor —, e o autor é o
 * dono do acesso, que é quem responde por ele.
 */
export const installAgentExtensions = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentInstallOutcome> => {
  const raw = Array.isArray(input.packages) ? input.packages : [];
  if (raw.length === 0) return { ok: false, error: '@core.marketplace/install.batch.empty' };
  if (raw.length > INSTALL_BATCH_MAX_PACKAGES) {
    return { ok: false, error: '@core.marketplace/install.batch.too-many', params: { max: String(INSTALL_BATCH_MAX_PACKAGES), count: String(raw.length) } };
  }
  const notPackage = raw.findIndex((item) => !isPackage(item));
  if (notPackage >= 0) return { ok: false, error: '@core.marketplace/install.batch.not-a-package', params: { index: String(notPackage) } };

  const actor = await identifyActor(session.userId, 'agent', session.permissions);
  const inputs: InstallExtensionInput[] = (raw as MarketplacePlugin[]).map((pkg) => ({
    package: pkg,
    source: 'private',
    version: pkg.manifest.version,
    authorId: session.userId,
    authorName: actor.name,
    authorPhotoURL: actor.photoURL || null,
  }));

  // A migração que roda código pede `automation.manage` DESTE acesso — o teto que o dono deu ao token, e
  // não tudo o que o dono pode.
  const deps = extensionInstallDeps(session.tenantId, session.userId, async () => {
    if (!grants(session.permissions, PERMISSION_AUTOMATION_MANAGE)) {
      throw new LocalizedError('@core.access/permission.denied', { permission: PERMISSION_AUTOMATION_MANAGE });
    }
    return session.permissions;
  });

  const plan = input.plan === true;
  const reports = await installExtensionBatch(deps, {
    tenantId: session.tenantId,
    actor: { userId: session.userId, name: actor.name },
    inputs,
    plan,
    options: { acceptDependencyRanges: input.acceptDependencyRanges === true },
    privateSources: new AdminPrivateSourceRepository(getDb()),
    validate: (pkg) => {
      const [issue] = validatePluginPackage(pkg);
      return issue ? { message: issue.message, ...(issue.messageParams ? { messageParams: issue.messageParams } : {}) } : null;
    },
  });

  return {
    ok: true,
    value: {
      plan,
      packages: reports.map((report) => ({
        id: report.id,
        version: report.version,
        outcome: report.outcome,
        ...(report.pending.length > 0 ? { pending: report.pending } : {}),
        ...(report.message ? agentText(catalog, report.message, report.messageParams) : {}),
        ...(report.issues ? { issues: report.issues.map((issue) => agentText(catalog, issue.message, issue.messageParams)) } : {}),
      })),
    },
  };
};
