// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/installExtension.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import type { InstalledExtension, InstalledExtensionSource } from '../../entities/InstalledExtension';
import type { ExtensionHistoryEntry, ExtensionHistoryVersion } from '../../entities/ExtensionHistory';
import type { ExtensionMigrationState } from '../../entities/ExtensionMigration';
import type { PluginMigration } from '../../schema/plugin/migration';
import { LocalizedError } from '../../errors/LocalizedError';
import { translationOverwriteIssue } from '../i18n/translationPackage';
import { applyPackageArtifacts, packageInstallIssues, type ArtifactDeps } from './MarketplaceInstallUseCases';
import { prefixChangeIssue } from './installCollisions';
import {
  DependencyRangeRefusal,
  crossExtensionRefIssues,
  dependencyRangeIssues,
  dependentRefIssues,
  emittedEventPrefixes,
} from './crossExtensionRefs';
import { appliedMigrationIds, pendingPluginMigrations, planPluginMigrations } from '../../services/pluginMigrations';
import {
  claimMigrationRun,
  recordMigrationBaseline,
  releaseMigrationRun,
  runMigrationQueue,
  type MigrationRunContext,
  type MigrationRunnerDeps,
  type MigrationRunOutcome,
} from './runPluginMigrations';
import { packageRevision } from './extensionHistory';
import { buildScreenKeyMap } from './screenModule';

/**
 * A INSTALAÇÃO de uma extensão — a porta única por onde toda aplicação de pacote passa (#59).
 *
 * Morava no store do front, e por isso só existia onde houvesse um navegador aberto: a tela de
 * Extensões, o onboarding das extensões padrão. Ela passou para cá sem mudar uma regra, e roda no
 * servidor pela callable `installExtension`; a tela chama a callable. Uma recusa nova escrita aqui vale
 * para toda entrada no mesmo commit — que é o que uma porta só garante.
 */

/**
 * O teto da callable de instalação. Migração roda dentro da chamada, e uma rodada de migração sobre uma
 * coleção grande leva minutos — o mesmo teto das outras operações de backend que varrem dado.
 */
export const INSTALL_EXTENSION_TIMEOUT_SECONDS = 540;

export interface InstallExtensionInput {
  package: MarketplacePlugin;
  source: InstalledExtensionSource;
  version: string;
  authorId: string;
  authorName: string;
  authorPhotoURL: string | null;
}

/**
 * O que quem aplica JÁ ACEITOU. Ausente, a porta recusa a troca que tiraria uma extensão do ar por
 * faixa de versão (`DependencyRangeRefusal`); com `acceptDependencyRanges`, aplica — é a resposta de
 * quem leu a lista e confirmou.
 */
export interface InstallOptions {
  acceptDependencyRanges?: boolean;
}

/** Quem aplica: carimba o histórico, as migrações e os artefatos que a convergência grava. */
export interface InstallActor {
  userId: string;
  name: string;
}

export interface InstallExtensionDeps {
  artifacts: ArtifactDeps;
  installed: {
    list(tenantId: string): Promise<InstalledExtension[]>;
    upsert(tenantId: string, extension: InstalledExtension): Promise<void>;
  };
  history: {
    record(tenantId: string, pluginId: string, entry: ExtensionHistoryEntry, version: ExtensionHistoryVersion): Promise<void>;
  };
  migrations: MigrationRunnerDeps;
  newRunId(): string;
  now(): Date;
}

export interface InstallExtensionRequest {
  tenantId: string;
  actor: InstallActor;
  input: InstallExtensionInput;
  options?: InstallOptions;
}

/**
 * O contexto de uma execução. `collections` é lido do escritório NA HORA (e não uma vez por
 * instalação) porque a fase `before` corre antes de os artefatos convergirem e a `after` depois: as
 * duas precisam do mapa como ele está no momento em que o código roda.
 */
export const migrationContext = async (
  deps: Pick<InstallExtensionDeps, 'artifacts' | 'now'>,
  tenantId: string,
  actor: InstallActor,
  pluginId: string,
  pkg: MarketplacePlugin,
  toVersion: string,
  fromVersion: string | null,
): Promise<MigrationRunContext> => {
  const screens = await deps.artifacts.screenRepository.getAll(tenantId);
  const keyMap = buildScreenKeyMap(pkg.screens ?? [], screens);
  return {
    pluginId,
    toVersion,
    fromVersion,
    collections: Object.fromEntries(keyMap),
    actor: { tenantId, userId: actor.userId, now: deps.now() },
  };
};

/**
 * Uma execução por vez, por escritório e por extensão. A reserva é transacional porque é aqui que
 * dois admins clicando "Atualizar" ao mesmo tempo se encontram; ela expira sozinha, para que uma
 * chamada interrompida no meio não deixe a extensão travada.
 */
export const withMigrationLock = async (
  deps: Pick<InstallExtensionDeps, 'migrations' | 'newRunId'>,
  ctx: MigrationRunContext,
  work: () => Promise<void>,
): Promise<void> => {
  const claimed = await claimMigrationRun(deps.migrations, ctx, deps.newRunId());
  if (!claimed) throw new LocalizedError('@core.marketplace/migration.error.locked');
  try {
    await work();
  } finally {
    await releaseMigrationRun(deps.migrations, ctx);
  }
};

export const failIfNotOk = (outcome: MigrationRunOutcome): void => {
  if (outcome.ok) return;
  throw new LocalizedError(outcome.failure.message, outcome.failure.messageParams);
};

const firstRefusal = (issue: { message: string; messageParams?: Record<string, string> } | null | undefined): void => {
  if (issue) throw new LocalizedError(issue.message, issue.messageParams);
};

/**
 * As recusas da porta, antes de qualquer gravação — separadas da aplicação para que o PLANO de um lote
 * (#59, fase 2) faça exatamente as mesmas perguntas, contra a lista que o escritório teria depois dos
 * pacotes anteriores do lote. `installed` é o que está instalado (ou estaria) no momento da pergunta.
 */
export const checkInstall = async (
  deps: Pick<InstallExtensionDeps, 'artifacts'>,
  tenantId: string,
  input: InstallExtensionInput,
  installed: readonly InstalledExtension[],
  options?: InstallOptions,
): Promise<void> => {
  const id = input.package.manifest.id;
  const existing = installed.find((extension) => extension.id === id);
  const others = installed.filter((extension) => extension.id !== id);

  /**
   * As recusas ficam AQUI, e não na tela que importa, porque esta é a porta por onde toda instalação
   * passa — do catálogo embutido, do registro público, da extensão privada, do arquivo escolhido à mão
   * e, desde a #59, de quem chama o servidor sem tela nenhuma. Posta em qualquer entrada, bastaria
   * entrar pela outra para burlá-la.
   */
  firstRefusal(translationOverwriteIssue(input.package, existing?.package));
  /**
   * A referência a um artefato de OUTRA extensão só resolve se a dona estiver aqui, na versão certa, e
   * declarando aquele artefato em `exports`. Falha fechada — instalar mesmo assim gravaria um passo
   * cujo alvo nunca existiu, e ele só falaria na primeira execução. O próprio pacote em instalação sai
   * da lista: reinstalar não é dependência de si.
   */
  firstRefusal(crossExtensionRefIssues(
    input.package,
    others.map((extension) => ({
      id: extension.id,
      version: extension.installedVersion,
      exports: extension.package.manifest.exports,
      eventPrefixes: emittedEventPrefixes(extension.package),
    })),
  )[0]);
  /**
   * E o mesmo portão no sentido inverso: aplicar esta versão CONVERGE os artefatos, e converger remove
   * os que ela deixou de trazer — inclusive um que outra extensão instalada referencia. Vale igual para
   * o prefixo de evento que a versão deixou de emitir: por isso a versão instalada vai junto.
   */
  const dependents = others.map((extension) => ({ id: extension.id, package: extension.package }));
  firstRefusal(dependentRefIssues(input.package, dependents, existing?.package)[0]);
  /**
   * A faixa de versão, nos dois sentidos, e a única recusa desta porta que aceita consentimento: a
   * troca que deixa outra extensão (ou esta) fora da faixa declarada não quebra artefato nenhum — ela
   * desliga a extensão na próxima carga. Recusar sempre travaria a atualização encadeada de duas
   * extensões; passar calado era o que deixava a dependente "instalada" e fora do ar sem aviso.
   */
  const ranges = dependencyRangeIssues(input.package, dependents, existing?.package);
  if (ranges.length > 0 && options?.acceptDependencyRanges !== true) throw new DependencyRangeRefusal(ranges);
  /**
   * O prefixo declarado não muda entre versões, e um nome que o escritório já usa para outra coisa é
   * recusa — antes viraria `nome_2`, e quem dependesse do nome declarado leria a coleção de outro dono.
   */
  firstRefusal(prefixChangeIssue(input.package, existing?.package));
  firstRefusal((await packageInstallIssues(deps.artifacts, input.package, tenantId))[0]);
};

export const installExtension = async (
  deps: InstallExtensionDeps,
  { tenantId, actor, input, options }: InstallExtensionRequest,
): Promise<InstalledExtension> => {
  const id = input.package.manifest.id;
  const installed = await deps.installed.list(tenantId);
  const existing = installed.find((extension) => extension.id === id);
  await checkInstall(deps, tenantId, input, installed, options);

  const now = deps.now();
  // Cópia independente e fiel: preserva apenas o estado local `active`; todo o resto vem da fonte.
  const extension: InstalledExtension = {
    id,
    tenantId,
    active: existing?.active ?? true,
    package: input.package,
    source: input.source,
    installedVersion: input.version,
    authorId: input.authorId,
    authorName: input.authorName,
    authorPhotoURL: input.authorPhotoURL,
    installedBy: existing?.installedBy ?? actor.userId,
    // Preservar é seguro: quem decide é o HASH. Código igual mantém a revisão; código alterado deixa de
    // casar com o hash gravado e volta a exigir o gesto.
    codeTrust: existing?.codeTrust ?? null,
    // Mesma razão, outro carimbo: quem aplica os artefatos de backend é o Microteia Console, e a
    // aplicação não pode apagar o que já existe no projeto. Se a versão nova exigir outra coisa, é o
    // FINGERPRINT que deixa de bater — e a extensão volta a ficar pendente sozinha.
    backendState: existing?.backendState ?? null,
    // Preservado pelo mesmo motivo: só o Console sabe por que recusou, e ele é quem o apaga.
    backendPending: existing?.backendPending ?? null,
    seededLookupOptions: existing?.seededLookupOptions ?? null,
    installedAt: existing?.installedAt ?? now,
    updatedAt: now,
  };

  /**
   * A fila de migração é planejada contra o pacote que ESTÁ CHEGANDO e contra o que este escritório já
   * aplicou — nunca por intervalo de versões. Instalação nova (sem `existing`) apenas carimba a fila:
   * migração conserta dado escrito por uma versão anterior desta extensão, e aqui esse dado não existe.
   */
  const plan = planPluginMigrations({
    migrations: input.package.migrations,
    appliedIds: appliedMigrationIds(await deps.migrations.repository.get(tenantId, id) ?? undefined),
    freshInstall: existing === undefined,
  });
  const hasMigrationWork = plan.before.length + plan.after.length + plan.baseline.length > 0;

  let record: InstalledExtension = extension;
  const applyArtifacts = async (): Promise<void> => {
    // Materializa os artefatos de DADOS (telas/actions/workflows/scripts) antes de gravar o registro — se
    // falhar, nada fica "instalado". Idempotente: reinstalar/atualizar reusa por sourceId.
    const applied = await applyPackageArtifacts(
      deps.artifacts,
      input.package,
      { tenantId, userId: actor.userId, now: deps.now() },
      existing?.seededLookupOptions ?? {},
    );
    record = { ...extension, seededLookupOptions: applied.seededLookupOptions };
    /**
     * A versão APLICADA entra no histórico antes de o registro ser gravado, pela mesma razão dos
     * artefatos: se o histórico não puder ser escrito, nada fica instalado. Entra a versão que está
     * sendo aplicada, e não a que sai — assim a última que o escritório teve já está registrada quando
     * ele desinstalar, e reaplicar uma versão vinda do próprio histórico não cria item nenhum.
     */
    const revision = await packageRevision(input.package);
    await deps.history.record(
      tenantId,
      id,
      { revision, version: input.version, source: input.source, appliedAt: deps.now(), appliedBy: actor.userId, appliedByName: actor.name },
      {
        revision,
        package: input.package,
        source: input.source,
        version: input.version,
        authorId: input.authorId,
        authorName: input.authorName,
        authorPhotoURL: input.authorPhotoURL,
      },
    );
    await deps.installed.upsert(tenantId, record);
  };

  // O caminho da esmagadora maioria: extensão sem migração não paga leitura, trava nem rodada.
  if (!hasMigrationWork) {
    await applyArtifacts();
    return record;
  }

  const fromVersion = existing?.installedVersion ?? null;
  const ctx = await migrationContext(deps, tenantId, actor, id, input.package, input.version, fromVersion);
  await withMigrationLock(deps, ctx, async () => {
    await recordMigrationBaseline(deps.migrations, plan.baseline, ctx);
    /**
     * A fase `before` roda enquanto a declaração ANTIGA ainda vale — é a única janela em que um campo
     * que a versão nova retira continua legível. Falha aqui aborta a atualização inteira, e nada foi
     * tocado ainda.
     */
    failIfNotOk(await runMigrationQueue(deps.migrations, plan.before, ctx));

    await applyArtifacts();

    /**
     * A fase `after` roda com os campos novos já declarados, e por isso com o mapa de coleções relido: a
     * convergência acabou de acontecer. Falha aqui NÃO desfaz a atualização (não há `down`): a versão
     * nova fica instalada e a extensão fica pendente, fora do boot, com o erro na tela de Extensões e o
     * gesto de retentar.
     */
    if (plan.after.length === 0) return;
    failIfNotOk(await runMigrationQueue(
      deps.migrations,
      plan.after,
      await migrationContext(deps, tenantId, actor, id, input.package, input.version, fromVersion),
    ));
  });
  return record;
};

/**
 * Retentar a fila fora de uma atualização. Aqui não há artefato a convergir no meio, então as duas
 * fases correm na mesma ordem em que foram declaradas — `before` e `after` só se distinguem quando
 * existe uma convergência entre elas.
 */
export const runPendingMigrations = async (
  deps: Pick<InstallExtensionDeps, 'artifacts' | 'migrations' | 'newRunId' | 'now'>,
  tenantId: string,
  actor: InstallActor,
  extension: InstalledExtension,
  state: ExtensionMigrationState | null,
): Promise<void> => {
  const pending: PluginMigration[] = pendingPluginMigrations(extension.package.migrations, state);
  if (pending.length === 0) return;
  const ctx = await migrationContext(
    deps, tenantId, actor, extension.id, extension.package, extension.installedVersion, extension.installedVersion,
  );
  await withMigrationLock(deps, ctx, async () => {
    failIfNotOk(await runMigrationQueue(deps.migrations, pending, ctx));
  });
};
