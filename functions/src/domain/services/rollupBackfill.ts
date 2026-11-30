import type { IAggregateBackfillRepository } from '../repositories/IAggregateBackfillRepository';
import type { IRollupRepository } from '../repositories/IRollupRepository';
import { planAggregateBackfill } from '../schema/aggregateBackfill';
import type { AggregateBackfillPlan, AggregateBackfillState } from '../schema/aggregateBackfill';
import { resolveWritableTable } from '../schema/mutationSpec';
import type { SchemaContext } from '../schema/pathResolver';
import { declaredRollupSignatures, rollupGroupIdentity, rollupGroupOf, rollupSignature } from '../schema/rollupSpec';
import type { RollupGroupValues, RollupSpec } from '../schema/rollupSpec';
import type { AggregateBackfillRoundResult } from './aggregateBackfill';
import { reconcileBackfillJobs, runBackfillRound } from './aggregateBackfill';
import { recountRollupGroup, rollupGroupRef, rollupSignatureHash } from './recountRollups';

/** Registros lidos por rodada. A rodada reconta cada grupo uma vez só, então a página pode ser maior que a dos pais. */
export const ROLLUP_BACKFILL_PAGE_SIZE = 300;

/** Grupos conferidos por rodada na limpeza — só leitura do documento do grupo e, se for o caso, exclusão. */
export const ROLLUP_CLEANUP_PAGE_SIZE = 500;

/** Grupos recontados ao mesmo tempo dentro de uma rodada. */
const GROUP_CONCURRENCY = 8;

/**
 * O cursor da fase de limpeza. Começa com `/`, que nenhum id de documento do Firestore tem: um cursor
 * de registro nunca é confundido com ele.
 */
export const ROLLUP_CLEANUP_CURSOR = '/cleanup';

/**
 * Por quanto tempo a lápide de um grupo vazio fica. Ela existe para barrar uma recontagem mais velha
 * ainda em voo — e nenhuma vive mais que a idade máxima de uma entrega do gatilho.
 */
export const ROLLUP_TOMBSTONE_TTL_MS = 24 * 60 * 60_000;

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

/**
 * O plano dos agregados, com uma diferença: o rollup que SAIU da declaração deixa grupos gravados, e
 * alguém tem de apagá-los. O agregado de campo não tem esse problema — o valor mora no próprio pai. Aqui,
 * o "esquecer" do plano vira uma passada sem nada a recontar, que só faz a limpeza.
 */
export const planRollupBackfill = (
  declared: Record<string, string>,
  state: AggregateBackfillState | null,
  now: number,
): AggregateBackfillPlan => {
  const plan = planAggregateBackfill(declared, state, now);
  if (plan.kind !== 'settle' || !state) return plan;
  const dropped = Object.keys(state.reconciled).some((name) => plan.reconciled[name] === undefined);
  return dropped ? { kind: 'start', pending: {}, reconciled: plan.reconciled } : plan;
};

const runPool = async <T>(items: readonly T[], size: number, work: (item: T) => Promise<void>): Promise<void> => {
  let next = 0;
  const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item);
    }
  });
  await Promise.all(lanes);
};

const emptyResult = (): AggregateBackfillRoundResult => ({
  processed: 0,
  written: 0,
  truncated: 0,
  failed: 0,
  failedIds: [],
  nextCursor: null,
  blocked: [],
});

/** O id depois do qual a limpeza continua, ou `null` no começo dela. */
const cleanupAfterId = (cursor: string): string | null =>
  cursor.length > ROLLUP_CLEANUP_CURSOR.length ? cursor.slice(ROLLUP_CLEANUP_CURSOR.length + 1) : null;

/**
 * Apaga os grupos que não valem mais: de um rollup que saiu da tela, de uma declaração anterior (a
 * assinatura mudou) ou a lápide velha de um grupo vazio. A leitura já ignora os dois primeiros — a
 * consulta pede a assinatura de agora —, então isto é economia de armazenamento, não correção.
 */
const cleanupRound = async (
  ctx: SchemaContext,
  tenantId: string,
  collection: string,
  cursor: string,
  deps: RollupBackfillDeps,
): Promise<AggregateBackfillRoundResult> => {
  const result = emptyResult();
  const current = new Map(rollupsOf(ctx, collection).map((rollup) => [rollup.name, rollupSignatureHash(rollup)]));
  const groups = await deps.rollupRepository.listGroups(
    tenantId,
    collection,
    cleanupAfterId(cursor),
    ROLLUP_CLEANUP_PAGE_SIZE,
  );
  const now = deps.now();
  const stale = groups.filter((group) =>
    current.get(group.rollup) !== group.signatureHash
    || (group.empty && now - group.asOfMs > ROLLUP_TOMBSTONE_TTL_MS),
  );
  await deps.rollupRepository.deleteGroups(tenantId, stale.map((group) => group.id));
  result.nextCursor = groups.length < ROLLUP_CLEANUP_PAGE_SIZE
    ? null
    : `${ROLLUP_CLEANUP_CURSOR}:${groups[groups.length - 1].id}`;
  return result;
};

/**
 * Uma página de registros: os grupos distintos que ela toca, em cada rollup pendente, são recontados
 * no banco — e cada grupo leva a marca da passada, para que a página seguinte, que encontra o mesmo
 * grupo de novo, não pague outra recontagem.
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
    result.nextCursor = ROLLUP_CLEANUP_CURSOR;
    return result;
  }

  const records = await deps.jobRepository.listParents(tenantId, collection, state.cursor, ROLLUP_BACKFILL_PAGE_SIZE);
  const groups = new Map<string, { rollup: RollupSpec; values: RollupGroupValues; id: string }>();
  for (const record of records) {
    let leftOut = false;
    for (const rollup of pending) {
      const values = rollupGroupOf(rollup, record.data);
      if (!values) {
        // Fora pela condição não conta: o registro que não é "lançado" não falta no balancete.
        if (rollup.where?.every((condition) => record.data[condition.field] === condition.equals) ?? true) leftOut = true;
        continue;
      }
      const key = `${rollup.name}\u0000${rollupGroupIdentity(values)}`;
      if (!groups.has(key)) groups.set(key, { rollup, values, id: rollupGroupRef(collection, rollup, values).id });
    }
    if (leftOut) result.truncated += 1;
  }

  const passes = await deps.rollupRepository.passesOf(tenantId, [...groups.values()].map((group) => group.id));
  const toRecount = [...groups.values()].filter((group) => passes.get(group.id) !== state.generation);

  await runPool(toRecount, GROUP_CONCURRENCY, async (group) => {
    try {
      await recountRollupGroup(deps.rollupRepository, tenantId, collection, group.rollup, group.values, state.generation);
      result.written += 1;
    } catch (error) {
      result.failed += 1;
      result.failedIds.push(`${group.rollup.name}:${rollupGroupIdentity(group.values)}`);
      deps.logger?.warn(`Recontagem do rollup ${collection}#${group.rollup.name} falhou: ${String(error)}`);
    }
  });

  result.processed = records.length;
  result.nextCursor = records.length < ROLLUP_BACKFILL_PAGE_SIZE
    ? ROLLUP_CLEANUP_CURSOR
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
    return claimed.cursor?.startsWith(ROLLUP_CLEANUP_CURSOR)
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
