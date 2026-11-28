import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { InstalledExtensionStoreContext, type InstallExtensionInput, type InstallOptions } from './useInstalledExtensions';
import { useTenant } from './useTenant';
import { useAuth } from './useAuth';
import { useDI } from '../infrastructure/di/useDI';
import { releasePackageArtifacts, type ArtifactDeps } from '../domain/usecases/plugins/MarketplaceInstallUseCases';
import { storeEvents, StoreEvents } from '../infrastructure/events/StoreEventEmitter';
import type { InstalledExtension } from '../domain/entities/InstalledExtension';
import { hashExtensionCode } from '../domain/usecases/plugins/extensionCodeTrust';
import { transpileScriptSource } from '../domain/services/scriptSource';
import { pendingPluginMigrations } from '../domain/services/pluginMigrations';
import type { MigrationRunnerDeps } from '../domain/usecases/plugins/runPluginMigrations';
import { runPendingMigrations } from '../domain/usecases/plugins/installExtension';
import type { ExtensionMigrationState } from '../domain/entities/ExtensionMigration';
import type { ExtensionHistory } from '../domain/entities/ExtensionHistory';
import type { AppliedBackend } from '../domain/entities/AppliedBackend';
import type { PluginMigration } from '../domain/schema/plugin/migration';
import { LocalizedError } from '../domain/errors/LocalizedError';
// Telas usam refresh por evento (não assinam onSnapshot ao vivo como workflows/actions/scripts).
// Sem estes emits, uma tela materializada na instalação não aparece no Form Design nem no menu.
const notifyArtifactStores = (): void => {
  storeEvents.emit(StoreEvents.SCREEN_DEFINITIONS_UPDATED);
  storeEvents.emit(StoreEvents.ACTIONS_UPDATED);
};

export const InstalledExtensionStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentTenant } = useTenant();
  const { user, effectiveName } = useAuth();
  const {
    installedExtensionRepository,
    extensionMigrationRepository,
    extensionHistoryRepository,
    appliedBackendRepository,
    screenDefinitionRepository,
    workflowDefinitionRepository,
    scriptRepository,
    lookupDefinitionRepository,
    lookupRepository,
    tagDefinitionRepository,
    actionRepository,
    reportRepository,
  } = useDI();

  const artifactDeps = useMemo<ArtifactDeps>(
    () => ({
      screenRepository: screenDefinitionRepository,
      workflowRepository: workflowDefinitionRepository,
      scriptRepository,
      lookupDefinitionRepository,
      lookupRepository,
      tagDefinitionRepository,
      actionRepository,
      reportRepository,
    }),
    [screenDefinitionRepository, workflowDefinitionRepository, scriptRepository, actionRepository, lookupDefinitionRepository, lookupRepository, tagDefinitionRepository, reportRepository],
  );

  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadedTenantId, setLoadedTenantId] = useState<string | null>(null);
  const [migrationStates, setMigrationStates] = useState<ReadonlyMap<string, ExtensionMigrationState>>(new Map());
  const [histories, setHistories] = useState<ReadonlyMap<string, ExtensionHistory>>(new Map());
  const [appliedBackend, setAppliedBackend] = useState<AppliedBackend | null>(null);
  const hasTenant = currentTenant !== null;

  /**
   * O executor de migração é o sandbox do servidor, pela callable que já existe: ela recebe o código
   * compilado no payload, então uma migração não precisa ser materializada como Script do escritório
   * nem exige function nova. A transpilação é a MESMA do Script (`transpileScriptSource`) — as duas
   * rodam no mesmo sandbox e por isso obedecem à mesma proibição de módulos.
   */
  const migrationDeps = useMemo<MigrationRunnerDeps>(
    () => ({
      transpile: transpileScriptSource,
      run: (compiledJs, providedParams) =>
        scriptRepository.runScript({
          tenantId: currentTenant?.id ?? '',
          compiledJs,
          inputParams: [],
          providedParams,
        }),
      repository: extensionMigrationRepository,
    }),
    [scriptRepository, extensionMigrationRepository, currentTenant],
  );

  useEffect(() => {
    if (!currentTenant) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpar estado local na troca de tenant é exigência arquitetural
      setInstalled([]);
      return;
    }
    setIsLoading(true);
    const tenantId = currentTenant.id;
    const unsubscribe = installedExtensionRepository.subscribe(tenantId, (list) => {
      setInstalled(list);
      setIsLoading(false);
      setLoadedTenantId(tenantId);
    });
    return () => unsubscribe();
  }, [currentTenant, installedExtensionRepository]);

  // O documento é do PROJETO, e não do escritório: trocar de tenant não muda o que ele diz, e por isso a
  // assinatura depende só de haver um tenant (e com ele um usuário autenticado), não de qual.
  useEffect(() => {
    if (!hasTenant) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpar estado local na saída do tenant é exigência arquitetural
      setAppliedBackend(null);
      return;
    }
    const unsubscribe = appliedBackendRepository.subscribe(setAppliedBackend);
    return () => unsubscribe();
  }, [hasTenant, appliedBackendRepository]);

  useEffect(() => {
    if (!currentTenant) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpar estado local na troca de tenant é exigência arquitetural
      setMigrationStates(new Map());
      return;
    }
    const unsubscribe = extensionMigrationRepository.subscribe(currentTenant.id, (states) => {
      setMigrationStates(new Map(states.map((state) => [state.pluginId, state])));
    });
    return () => unsubscribe();
  }, [currentTenant, extensionMigrationRepository]);

  /**
   * Só o ÍNDICE do histórico é assinado — dez linhas de metadados por extensão. O pacote de cada
   * entrada fica na subcoleção e só é lido por quem escolhe voltar àquela versão: assiná-lo aqui
   * traria megabytes a cada carga da aplicação para uma pergunta que quase ninguém faz.
   */
  useEffect(() => {
    if (!currentTenant) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpar estado local na troca de tenant é exigência arquitetural
      setHistories(new Map());
      return;
    }
    const unsubscribe = extensionHistoryRepository.subscribe(currentTenant.id, (list) => {
      setHistories(new Map(list.map((history) => [history.pluginId, history])));
    });
    return () => unsubscribe();
  }, [currentTenant, extensionHistoryRepository]);

  const installedOf = useCallback(
    (id: string) => installed.find((extension) => extension.id === id),
    [installed],
  );

  /**
   * A aplicação acontece no SERVIDOR, pela porta única (`installExtension`, #59): as recusas, a
   * convergência dos artefatos, o histórico e as migrações. Daqui só sai o pedido; a lista volta pela
   * assinatura de `installed_extensions`, e as telas e actions pelos eventos de sempre.
   */
  const install = useCallback(async (input: InstallExtensionInput, options?: InstallOptions) => {
    if (!currentTenant || !user) return;
    await installedExtensionRepository.install(currentTenant.id, input, options);
    notifyArtifactStores();
  }, [currentTenant, user, installedExtensionRepository]);

  /**
   * Voltar a uma versão do histórico. O pacote é lido da entrada e entregue à MESMA `install` — não há
   * caminho de rollback separado, e por isso a volta paga tudo o que uma aplicação paga: artefatos
   * convergidos, migração planejada contra o que este escritório já aplicou, e a confiança de código
   * reavaliada pelo hash.
   */
  const restore = useCallback(async (id: string, revision: string, options?: InstallOptions) => {
    if (!currentTenant) return;
    const version = await extensionHistoryRepository.getVersion(currentTenant.id, id, revision);
    if (!version) throw new LocalizedError('@core.marketplace/history.error.missing');
    await install({
      package: version.package,
      source: version.source,
      version: version.version,
      authorId: version.authorId,
      authorName: version.authorName,
      authorPhotoURL: version.authorPhotoURL,
    }, options);
  }, [currentTenant, extensionHistoryRepository, install]);

  const pendingMigrationsOf = useCallback(
    (id: string): PluginMigration[] => {
      const extension = installed.find((candidate) => candidate.id === id);
      if (!extension) return [];
      return pendingPluginMigrations(extension.package.migrations, migrationStates.get(id) ?? null);
    },
    [installed, migrationStates],
  );

  /** Retentar a fila fora de uma atualização — o mesmo auxiliar da instalação, ver `runPendingMigrations`. */
  const runMigrations = useCallback(async (id: string) => {
    if (!currentTenant || !user) return;
    const extension = installed.find((candidate) => candidate.id === id);
    if (!extension) return;
    await runPendingMigrations(
      { artifacts: artifactDeps, migrations: migrationDeps, newRunId: () => crypto.randomUUID(), now: () => new Date() },
      currentTenant.id,
      { userId: user.id, name: effectiveName },
      extension,
      migrationStates.get(id) ?? null,
    );
  }, [currentTenant, user, effectiveName, installed, migrationStates, artifactDeps, migrationDeps]);

  const setActive = useCallback(async (id: string, active: boolean) => {
    if (!currentTenant) return;
    await installedExtensionRepository.setActive(currentTenant.id, id, active);
    setInstalled((prev) => prev.map((e) => (e.id === id ? { ...e, active } : e)));
  }, [currentTenant, installedExtensionRepository]);

  const trustCode = useCallback(async (id: string) => {
    if (!currentTenant || !user) return;
    const extension = installed.find((candidate) => candidate.id === id);
    if (!extension) return;
    const hash = await hashExtensionCode(extension.package);
    if (!hash) return;
    const trust = {
      hash,
      trustedBy: user.id,
      trustedByName: effectiveName,
      trustedAt: new Date(),
    };
    await installedExtensionRepository.setCodeTrust(currentTenant.id, id, trust);
    setInstalled((prev) => prev.map((e) => (e.id === id ? { ...e, codeTrust: trust } : e)));
  }, [currentTenant, user, effectiveName, installed, installedExtensionRepository]);

  const uninstall = useCallback(async (id: string) => {
    if (!currentTenant || !user) return;
    // Libera (refcount) os artefatos de dados: só apaga o que nenhuma outra extensão usa. Os registros
    // das telas removidas ficam órfãos (estrutura some, dados ficam). Depois remove o registro da cópia.
    await releasePackageArtifacts(artifactDeps, id, { tenantId: currentTenant.id, userId: user.id, now: new Date() });
    await installedExtensionRepository.delete(currentTenant.id, id);
    notifyArtifactStores();
    setInstalled((prev) => prev.filter((e) => e.id !== id));
  }, [currentTenant, user, installedExtensionRepository, artifactDeps]);

  const value = useMemo(
    () => ({
      installed,
      isLoading,
      isLoaded: currentTenant !== null && loadedTenantId === currentTenant.id,
      migrationStates,
      histories,
      appliedBackend,
      install,
      setActive,
      trustCode,
      uninstall,
      installedOf,
      pendingMigrationsOf,
      runMigrations,
      restore,
    }),
    [
      installed, isLoading, loadedTenantId, currentTenant, migrationStates, histories, appliedBackend, install,
      setActive, trustCode, uninstall, installedOf, pendingMigrationsOf, runMigrations, restore,
    ],
  );

  return <InstalledExtensionStoreContext.Provider value={value}>{children}</InstalledExtensionStoreContext.Provider>;
};
