import { getDb } from '../firebase/initFirebase';
import type { InstallExtensionDeps } from '../../domain/usecases/plugins/installExtension';
import { transpileScriptSource } from '../../domain/services/scriptSource';
import { adminArtifactDeps } from '../../data/repositories/extensionInstall/AdminArtifactRepositories';
import {
  AdminExtensionHistoryRepository,
  AdminExtensionMigrationRepository,
  AdminInstalledExtensionRepository,
} from '../../data/repositories/extensionInstall/AdminExtensionRecordRepositories';
import { runTenantScript } from '../workflow/sandbox/runTenantScript';

/**
 * As dependências da instalação pelo servidor (#59), as mesmas para a callable da tela e para a
 * ferramenta de agente. O que cada entrada decide é só COMO conferir `automation.manage` antes de uma
 * migração rodar código — a callable pergunta pelo usuário autenticado, o agente pelo teto do acesso —, e
 * por isso é a única coisa que ela entrega.
 *
 * A migração é CÓDIGO que lê e grava como automação, e por isso pede o que a callable `runScript` sempre
 * pediu à tela que a mandava. Cobrada na hora de rodar, e não na entrada, porque a imensa maioria das
 * instalações não migra nada (GHSA-r7pr-g57x-rgcp).
 */
export const extensionInstallDeps = (
  tenantId: string,
  userId: string,
  migrationPermissions: () => Promise<string[]>,
): InstallExtensionDeps => {
  const db = getDb();
  return {
    artifacts: adminArtifactDeps(db),
    installed: new AdminInstalledExtensionRepository(db),
    history: new AdminExtensionHistoryRepository(db),
    migrations: {
      transpile: transpileScriptSource,
      run: async (compiledJs, providedParams) => runTenantScript({
        tenantId,
        userId,
        permissions: await migrationPermissions(),
        compiledJs,
        inputParams: [],
        providedParams,
      }),
      repository: new AdminExtensionMigrationRepository(db),
    },
    newRunId: () => crypto.randomUUID(),
    now: () => new Date(),
  };
};
