import type { IAggregateBackfillRepository } from '../repositories/IAggregateBackfillRepository';
import type { IRollupRepository, RollupLedgerKind } from '../repositories/IRollupRepository';
import type { AggregateBackfillPlan, AggregateBackfillState } from '../schema/aggregateBackfill';
import { resolveWritableTable } from '../schema/mutationSpec';
import type { SchemaContext } from '../schema/pathResolver';
import { declaredRollupSignatures, planRollupBackfill, rollupGroupOf, rollupSignature } from '../schema/rollupSpec';
import type { RollupSpec } from '../schema/rollupSpec';
import type { AggregateBackfillRoundResult } from './aggregateBackfill';
import { reconcileBackfillJobs, runBackfillRound } from './aggregateBackfill';
import { applyRollupLedger, rollupLedgerTarget, rollupSignatureHash } from './rollupLedger';

export { planRollupBackfill };

/** Registros lidos por rodada. */
export const ROLLUP_BACKFILL_PAGE_SIZE = 300;

/**
 * Registros por transação do razão. A transação grava a contribuição de cada um e os grupos tocados — até
 * dois por registro —, e 100 deixa folga no teto de 500 gravações dela.
 */
export const ROLLUP_LEDGER_CHUNK = 100;

/** Documentos do razão conferidos por rodada na limpeza. */
export const ROLLUP_CLEANUP_PAGE_SIZE = 500;

/**
 * Os cursores da limpeza: primeiro os grupos, depois as contribuições. Começam com `/`, que nenhum id de
 * documento do Firestore tem — um cursor de registro nunca é confundido com eles.
 */
export const ROLLUP_CLEANUP_GROUPS_CURSOR = '/cleanup-groups';
export const ROLLUP_CLEANUP_CONTRIBUTIONS_CURSOR = '/cleanup-contributions';

export interface RollupBackfillDeps {
  jobRepository: Pick<IAggregateBackfillRepository, 'listStates' | 'update' | 'listParents'>;
  rollupRepository: IRollupRepository;
  /** O contexto relido do banco, sem cache: a rodada não pode agir sobre a declaração de antes. */
  freshSchemaContext: (tenantId: string) => Promise<SchemaContext>;
  now: () => number;
  logger?: { warn: (message: string) => void };
}

const rollupsOf = (ctx: SchemaContext, collection: string): RollupSpec[] =>
  ctx.screens.get(collection)?.rollups ?? [];

const emptyResult = (): AggregateBackfillRoundResult => ({
  processed: 0,
  written: 0,
  truncated: 0,
  failed: 0,
  failedIds: [],
  nextCursor: null,
  blocked: [],
});

const chunksOf = <T>(items: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
};

/** O id depois do qual a fase da limpeza continua, ou `null` no começo dela. */
const afterIdOf = (cursor: string, prefix: string): string | null =>
  cursor.length > prefix.length ? cursor.slice(prefix.length + 1) : null;

/**
 * Apaga o que não vale mais no razão: o de um rollup que saiu da tela e o de uma declaração anterior (a
 * assinatura mudou). A leitura do relatório já ignora os dois — ela pede a assinatura de agora —, mas uma
 * contribuição antiga também é um documento por registro, e o razão de uma declaração morta não pode ficar
 * para sempre.
 */
const cleanupRound = async (
  ctx: SchemaContext,
  tenantId: string,
  collection: string,
  cursor: string,
  deps: RollupBackfillDeps,
): Promise<AggregateBackfillRoundResult> => {
  const result = emptyResult();
  const groupsPhase = cursor.startsWith(ROLLUP_CLEANUP_GROUPS_CURSOR);
  const kind: RollupLedgerKind = groupsPhase ? 'groups' : 'contributions';
  const prefix = groupsPhase ? ROLLUP_CLEANUP_GROUPS_CURSOR : ROLLUP_CLEANUP_CONTRIBUTIONS_CURSOR;
  const current = new Map(rollupsOf(ctx, collection).map((rollup) => [rollup.name, rollupSignatureHash(rollup)]));

  const entries = await deps.rollupRepository.listLedger(tenantId, kind, collection, afterIdOf(cursor, prefix), ROLLUP_CLEANUP_PAGE_SIZE);
  const stale = entries.filter((entry) => current.get(entry.rollup) !== entry.signatureHash);
  await deps.rollupRepository.deleteLedger(tenantId, kind, stale.map((entry) => entry.id));

  if (entries.length === ROLLUP_CLEANUP_PAGE_SIZE) {
    result.nextCursor = `${prefix}:${entries[entries.length - 1].id}`;
  } else {
    result.nextCursor = groupsPhase ? ROLLUP_CLEANUP_CONTRIBUTIONS_CURSOR : null;
  }
  return result;
};

/**
 * Uma página de registros: o razão de cada rollup pendente é levado ao estado deles, em transações de
 * `ROLLUP_LEDGER_CHUNK`. Idempotente — o registro cuja contribuição já está certa não muda nada —, então uma
 * página refeita depois de uma falha não conta nada duas vezes.
 *
 * `truncated` conta aqui os registros que ficaram FORA de algum rollup por ter uma chave do grupo vazia.
 * Não é falha: é o que a declaração diz. Mas é o número que explica um total menor que o esperado.
 */
const recordsRound = async (
  ctx: SchemaContext,
  tenantId: string,
  collection: string,
  state: AggregateBackfillState,
  deps: RollupBackfillDeps,
): Promise<AggregateBackfillRoundResult> => {
  const result = emptyResult();
  const pending = rollupsOf(ctx, collection).filter((rollup) => state.pending[rollup.name] === rollupSignature(rollup));
  const outcome = resolveWritableTable(collection, ctx);
  if (pending.length === 0 || !outcome.ok || outcome.value.kind === 'lookup') {
    result.nextCursor = ROLLUP_CLEANUP_GROUPS_CURSOR;
    return result;
  }

  const records = await deps.jobRepository.listParents(tenantId, collection, state.cursor, ROLLUP_BACKFILL_PAGE_SIZE);
  for (const record of records) {
    const leftOut = pending.some((rollup) =>
      rollupGroupOf(rollup, record.data) === null
      // Fora pela condição não conta: o registro que não é "lançado" não falta no balancete.
      && (rollup.where ?? []).every((condition) => record.data[condition.field] === condition.equals));
    if (leftOut) result.truncated += 1;
  }

  // Os rollups correm juntos, e os lotes de cada um em sequência (#104): com dez rollups, a página seriam
  // trinta transações em fila, perto do prazo da rodada. Rollups diferentes não gravam documento em comum.
  await Promise.all(pending.map(async (rollup) => {
    const target = rollupLedgerTarget(collection, rollup);
    for (const chunk of chunksOf(records.map((record) => record.id), ROLLUP_LEDGER_CHUNK)) {
      try {
        const plan = await applyRollupLedger(deps.rollupRepository, tenantId, target, chunk);
        result.written += plan.groups.length;
      } catch (error) {
        result.failed += 1;
        result.failedIds.push(`${rollup.name}:${chunk[0]}`);
        deps.logger?.warn(`Razão do rollup ${collection}#${rollup.name} falhou a partir de ${chunk[0]}: ${String(error)}`);
      }
    }
  }));

  result.processed = records.length;
  result.nextCursor = records.length < ROLLUP_BACKFILL_PAGE_SIZE
    ? ROLLUP_CLEANUP_GROUPS_CURSOR
    : records[records.length - 1].id;
  return result;
};

/** Uma rodada do preenchimento dos rollups de uma coleção: uma página de registros, ou uma de limpeza. */
export const runRollupBackfillRound = async (
  tenantId: string,
  collection: string,
  deps: RollupBackfillDeps,
): Promise<void> =>
  runBackfillRound(deps.jobRepository, tenantId, collection, deps.now, async (claimed) => {
    const ctx = await deps.freshSchemaContext(tenantId);
    return claimed.cursor?.startsWith('/')
      ? cleanupRound(ctx, tenantId, collection, claimed.cursor, deps)
      : recordsRound(ctx, tenantId, collection, claimed, deps);
  });

/**
 * Confere o que cada coleção declara contra o que já foi preenchido e põe em marcha o que falta. A porta
 * é a gravação da tela, como a dos agregados: o pacote, o Form Design, o MCP e o Console mudam a tela por
 * caminhos diferentes, e todos gravam `screenDefinitions`.
 */
export const reconcileRollupBackfills = async (
  tenantId: string,
  deps: RollupBackfillDeps,
  onlyKinds?: ReadonlySet<AggregateBackfillPlan['kind']>,
): Promise<number> => {
  const ctx = await deps.freshSchemaContext(tenantId);
  const declared = new Map<string, Record<string, string>>();
  for (const [collection, screen] of ctx.screens) {
    const signatures = declaredRollupSignatures(screen.rollups ?? []);
    if (Object.keys(signatures).length > 0) declared.set(collection, signatures);
  }
  return reconcileBackfillJobs(deps.jobRepository, tenantId, declared, planRollupBackfill, deps.now, onlyKinds);
};
