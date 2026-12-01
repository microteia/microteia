import type { IScreenDefinitionProvider } from '../repositories/IScreenDefinitionProvider';
import type {
  AggregateClaimRef,
  AggregateSettleOutcome,
  IAggregateSettlementRepository,
} from '../repositories/IAggregateSettlementRepository';
import type { IWorkflowQueryRepository } from '../repositories/IWorkflowQueryRepository';
import {
  aggregateChildren,
  aggregationChildFields,
  collectAggregationsFor,
  readChildField,
} from '../schema/aggregationSpec';
import type { AggregationTarget } from '../schema/aggregationSpec';
import { AGGREGATION_MAX_CHILDREN } from '../schema/aggregateBackfill';
import { flattenDataLeaves, resolveWritableTable, setValueAtPath } from '../schema/mutationSpec';
import { getValueAtPath, parsePath } from '../schema/pathResolver';
import type { SchemaContext } from '../schema/pathResolver';
import { formatAndValidateRecord } from '../schema/recordRules';
import { withAmbientTimeZone } from '../schema/clockGate';
import { tableMentionsBusinessDays } from '../schema/recordRules';
import { mentionsBusinessDays, type BusinessCalendarSet } from '../schema/time/businessDays';
import { withAmbientBusinessCalendars } from '../schema/time/businessDaysGate';
import { businessCalendarsFor } from './businessCalendarScope';

/** O que a CONTA dos agregados precisa — a mesma no motor vivo e no recálculo. */
export interface AggregateRecomputeDeps {
  screenProvider: IScreenDefinitionProvider;
  queryRepository: IWorkflowQueryRepository;
  logger?: { warn: (message: string) => void };
  /** O fuso do escritório, para o `today()` de um filtro ou de um `compute` recalculado aqui. */
  timeZoneOf?: (tenantId: string) => Promise<string>;
  /** Os calendários de dias úteis, lidos só quando um filtro ou uma regra do pai conta dias úteis. */
  businessCalendarsOf?: (tenantId: string) => Promise<BusinessCalendarSet | null>;
}

/** O motor vivo grava sob a marca (#80); o recálculo tem a gravação própria dele. */
export interface AggregateLiveDeps extends AggregateRecomputeDeps {
  settlement: IAggregateSettlementRepository;
  now: () => number;
}

const asRecordId = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/**
 * Igualdade ESTRUTURAL: `latest` copia o valor do filho como está, e ele pode ser uma lista (uma
 * referência de vários, uma seleção múltipla) — que chega como array NOVO a cada leitura. Com `===`,
 * o mesmo valor pareceria diferente, o pai seria regravado a cada mudança de filho e o `.saved` dele
 * seria republicado sem nada ter mudado.
 */
const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
};

/** A coleção É a entidade: não há mais coleção física compartilhada por várias telas. */
export const resolveChildTable = (collection: string): string => collection;

/**
 * Só recalcula quando a mudança no filho pode ter mexido no agregado: o pai vinculado mudou, o campo
 * medido mudou, uma chave do `orderBy` mudou (é ela que decide QUAL filho o `latest` copia), ou existe
 * filtro (que pode depender de qualquer campo). Sem isso, toda edição de um filho custaria uma query
 * por agregado.
 */
const changeAffectsAggregate = (
  ctx: SchemaContext,
  childTable: string,
  target: AggregationTarget,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): boolean => {
  if (!before || !after) return true;
  if (target.aggregation.filter?.trim()) return true;

  const { via, field, op, orderBy } = target.aggregation;
  const changed = (key: string): boolean =>
    !sameValue(readChildField(ctx, childTable, before, key), readChildField(ctx, childTable, after, key));

  if (changed(via)) return true;
  if (op === 'count') return false;
  if (op === 'latest' && (orderBy ?? []).some((order) => changed(order.path))) return true;
  if (!field) return false;

  return changed(field);
};

/** O que muda no pai: as folhas que diferem do que está gravado, ou `null` se nada muda. */
export interface AggregatePatch {
  payload: Record<string, unknown> | null;
  /** Algum dos agregados bateu no teto de filhos lidos — o valor pode estar incompleto. */
  truncated: boolean;
}

/** Os valores dos agregados de UM pai, já calculados sobre os filhos — falta só confrontá-los com o pai. */
interface AggregateValues {
  table: string | null;
  values: Record<string, unknown>;
  truncated: boolean;
  timeZone: string | undefined;
  calendars: BusinessCalendarSet | null | undefined;
}

/**
 * Consulta os filhos UMA vez por vínculo (`from` + `via`) e calcula sobre a mesma leitura todos os
 * campos que agregam por ele, trazendo de cada filho só as chaves que esses campos leem (#80). Antes,
 * cada campo consultava os irmãos de novo, com o documento inteiro: dezesseis agregados sobre um filho
 * de 260 campos eram dezesseis leituras completas por gravação de filho.
 */
const readAggregateValues = async (
  ctx: SchemaContext,
  targets: readonly AggregationTarget[],
  tenantId: string,
  parentId: string,
  deps: AggregateRecomputeDeps,
): Promise<AggregateValues> => {
  const values: Record<string, unknown> = {};
  const timeZone = await deps.timeZoneOf?.(tenantId);
  const calendars = await businessCalendarsFor(
    deps,
    tenantId,
    targets.some(
      (target) =>
        mentionsBusinessDays(JSON.stringify(target.aggregation)) || tableMentionsBusinessDays(ctx, target.parentTable),
    ),
  );

  const links = new Map<string, { collection: string; via: string; targets: AggregationTarget[] }>();
  for (const target of targets) {
    const child = resolveWritableTable(target.aggregation.from, ctx);
    if (!child.ok || child.value.kind === 'lookup') continue;
    const { via } = target.aggregation;
    const key = `${child.value.physicalCollection}\u0000${via}`;
    const link = links.get(key) ?? { collection: child.value.physicalCollection, via, targets: [] };
    link.targets.push(target);
    links.set(key, link);
  }

  let truncated = false;
  let table: string | null = null;
  for (const link of links.values()) {
    const rows = await deps.queryRepository.queryByEquality(
      tenantId,
      link.collection,
      [{ path: link.via, value: parentId }],
      AGGREGATION_MAX_CHILDREN,
      undefined,
      aggregationChildFields(link.targets.map((target) => target.aggregation)),
    );
    if (rows.length === AGGREGATION_MAX_CHILDREN) {
      truncated = true;
      deps.logger?.warn(
        `Agregado(s) ${link.targets.map((target) => `"${target.label}"`).join(', ')} em ${link.targets[0].parentTable}/${parentId}: limite de ${AGGREGATION_MAX_CHILDREN} filhos atingido, o valor pode estar incompleto`,
      );
    }

    for (const target of link.targets) {
      const value = withAmbientBusinessCalendars(calendars, () =>
        withAmbientTimeZone(timeZone, () => aggregateChildren(ctx, target.aggregation, target.aggregation.from, rows)),
      );
      setValueAtPath(values, target.parentPath, value);
      table = target.parentTable;
    }
  }

  return { table, values, truncated, timeZone, calendars };
};

/**
 * Confronta os valores com o pai como ele está e devolve só as folhas que mudam. É síncrona de
 * propósito: a gravação do motor vivo a chama DENTRO da transação, sobre a versão do pai lida ali.
 *
 * Os campos entram num patch só, que passa pelo gate com `baseline`: um campo `compute` que dependa
 * de um agregado é recalculado no mesmo write — é o que faz agregação e valor calculado se comporem.
 */
const patchAgainst = (
  ctx: SchemaContext,
  read: AggregateValues,
  parentId: string,
  baseline: Record<string, unknown>,
  deps: AggregateRecomputeDeps,
): Record<string, unknown> | null => {
  const table = read.table;
  if (!table) return null;

  // O agregado é FATO sobre os filhos: uma regra do campo, ou a validação de um `compute` que
  // depende dele, não pode impedir que ele seja gravado — recusar deixaria o pai com o valor de
  // antes, que é falso. A recusa vai para o log, e o valor vai para o registro.
  const ruled = withAmbientBusinessCalendars(read.calendars, () =>
    withAmbientTimeZone(read.timeZone, () => formatAndValidateRecord(ctx, table, read.values, { baseline })),
  );
  if (ruled.issues.length > 0) {
    deps.logger?.warn(
      `Agregado em ${table}/${parentId} gravado apesar de ${ruled.issues.length} recusa(s) de regra: ${ruled.issues.map((issue) => issue.path).join(', ')}`,
    );
  }

  // Guarda de recursão: sem diferença real, não grava — e sem write o `.saved` do pai não dispara,
  // encerrando a cascata. É o que substitui um limite de profundidade.
  const changed = flattenDataLeaves(ruled.data).filter(
    (leaf) => !sameValue(getValueAtPath(baseline, parsePath(leaf.path)), leaf.value),
  );
  if (changed.length === 0) return null;

  const payload: Record<string, unknown> = {};
  for (const leaf of changed) setValueAtPath(payload, leaf.path, leaf.value);
  return payload;
};

/**
 * Calcula os agregados de UM pai — um ou vários campos da mesma tela — e devolve só o que mudou.
 * É a mesma conta para o motor vivo e para o recálculo: o que os separa é como gravam.
 */
export const computeAggregatePatch = async (
  ctx: SchemaContext,
  targets: readonly AggregationTarget[],
  tenantId: string,
  parentId: string,
  baseline: Record<string, unknown>,
  deps: AggregateRecomputeDeps,
): Promise<AggregatePatch> => {
  const read = await readAggregateValues(ctx, targets, tenantId, parentId, deps);
  return { payload: patchAgainst(ctx, read, parentId, baseline, deps), truncated: read.truncated };
};

/**
 * Recalcula, sob a marca, os campos de um pai que agregam sobre uma coleção filha.
 *
 * A ordem é o que dá a garantia (#80): reivindicar ANTES de consultar. A reivindicação que vence é a
 * última gravada, e a dona dela consultou depois de todo filho cujo gatilho já tinha reivindicado —
 * cada filho é gravado antes de o gatilho dele rodar. As outras invocações desistem na transação, sem
 * gravar um total que a leitura delas já não sustenta. O filho gravado depois dispara o próprio gatilho,
 * que reivindica por cima.
 */
const settleParent = async (
  ctx: SchemaContext,
  ref: AggregateClaimRef,
  targets: readonly AggregationTarget[],
  deps: AggregateLiveDeps,
): Promise<AggregateSettleOutcome | null> => {
  const parent = resolveWritableTable(ref.table, ctx);
  if (!parent.ok || parent.value.kind === 'lookup') return null;

  const token = await deps.settlement.claim(ref, new Date(deps.now()));
  const read = await readAggregateValues(ctx, targets, ref.tenantId, ref.parentId, deps);
  return deps.settlement.settle(ref, parent.value.physicalCollection, token, (baseline) =>
    patchAgainst(ctx, read, ref.parentId, baseline, deps),
  );
};

/**
 * Recalcula todos os agregados afetados pela mudança de um registro filho. Alcança tanto o pai atual
 * quanto o anterior — um filho que troca de pai precisa baixar o total de um e subir o do outro.
 *
 * Cada pai é recalculado UMA vez, com todos os campos dele que agregam sobre esta coleção — e não só
 * os afetados: a invocação que vence a marca é a única que grava, e precisa cobrir o que as que
 * desistiram iam gravar. Era um `update` por campo, e cada um acordava os gatilhos do pai de novo.
 *
 * Um pai que falha não impede os outros, e a falha volta para quem chamou depois deles — é ela que faz
 * o gatilho ser reentregue.
 */
export const recomputeAggregatesForChildChange = async (
  tenantId: string,
  childCollection: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  deps: AggregateLiveDeps,
): Promise<void> => {
  const childTable = resolveChildTable(childCollection);

  const ctx = await deps.screenProvider.getSchemaContext(tenantId);
  const targets = collectAggregationsFor(ctx, childTable, (unresolved) =>
    deps.logger?.warn(
      `Agregado ${unresolved.parentTable}.${unresolved.fieldKey} (de ${unresolved.from}) ignorado: o pai não resolve para uma coleção gravável.`,
    ),
  );
  if (targets.length === 0) return;

  const parents = new Map<string, { table: string; parentId: string }>();
  for (const target of targets) {
    if (!changeAffectsAggregate(ctx, childTable, target, before, after)) continue;
    for (const source of [before, after]) {
      if (!source) continue;
      const parentId = asRecordId(readChildField(ctx, childTable, source, target.aggregation.via));
      if (parentId) parents.set(`${target.parentTable}\u0000${parentId}`, { table: target.parentTable, parentId });
    }
  }

  let failure: unknown = null;
  for (const { table, parentId } of parents.values()) {
    try {
      await settleParent(
        ctx,
        { tenantId, table, parentId, from: childTable },
        targets.filter((target) => target.parentTable === table),
        deps,
      );
    } catch (error) {
      failure ??= error;
      deps.logger?.warn(`Recálculo dos agregados de ${table}/${parentId} falhou: ${String(error)}`);
    }
  }
  if (failure) throw failure;
};

/**
 * Entrega do gatilho mais velha que isto não é refeita: com `retry`, o Firebase reentrega uma falha
 * por dias, e uma falha determinística viraria custo sem fim. O que ela deixar para trás é a marca, e
 * a marca é da varredura.
 */
export const AGGREGATE_EVENT_MAX_AGE_MS = 30 * 60_000;

/**
 * Marca mais velha que isto foi abandonada: a invocação que a reivindicou morreu (memória, tempo) e as
 * reentregas já desistiram. Maior que `AGGREGATE_EVENT_MAX_AGE_MS`, para a varredura não disputar o pai
 * com uma reentrega que ainda vai acontecer.
 */
export const AGGREGATE_CLAIM_STALE_MS = AGGREGATE_EVENT_MAX_AGE_MS + 5 * 60_000;

export interface AggregateSweepResult {
  recomputed: number;
  released: number;
  failed: number;
}

/**
 * Termina o que uma invocação derrubada deixou: recalcula o pai de cada marca abandonada, com os
 * campos que a declaração tem AGORA. A marca cujo pai não tem mais agregado sobre aquela coleção é só
 * apagada.
 */
export const sweepStaleAggregateClaims = async (
  deps: AggregateLiveDeps,
  limit: number,
): Promise<AggregateSweepResult> => {
  const result: AggregateSweepResult = { recomputed: 0, released: 0, failed: 0 };
  const stale = await deps.settlement.listStale(new Date(deps.now() - AGGREGATE_CLAIM_STALE_MS), limit);
  const contexts = new Map<string, Promise<SchemaContext>>();

  for (const claim of stale) {
    const ref: AggregateClaimRef = { tenantId: claim.tenantId, table: claim.table, parentId: claim.parentId, from: claim.from };
    try {
      const ctxPromise = contexts.get(claim.tenantId) ?? deps.screenProvider.getSchemaContext(claim.tenantId);
      contexts.set(claim.tenantId, ctxPromise);
      const ctx = await ctxPromise;
      const targets = collectAggregationsFor(ctx, claim.from).filter((target) => target.parentTable === claim.table);
      const outcome = targets.length > 0 ? await settleParent(ctx, ref, targets, deps) : null;
      if (outcome) {
        result.recomputed += 1;
      } else {
        await deps.settlement.release(ref, claim.token);
        result.released += 1;
      }
    } catch (error) {
      result.failed += 1;
      deps.logger?.warn(`Varredura do agregado de ${claim.table}/${claim.parentId} (de ${claim.from}) falhou: ${String(error)}`);
    }
  }
  return result;
};
