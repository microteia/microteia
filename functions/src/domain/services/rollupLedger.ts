import { createHash } from 'crypto';
import { addDecimal } from '../schema/decimalPrecision';
import type { IRollupRepository } from '../repositories/IRollupRepository';
import { isBookkeepingWrite } from './recordBookkeeping';
import type { IScreenDefinitionProvider } from '../repositories/IScreenDefinitionProvider';
import { ROLLUP_ROOT_KEY, rollupGroupIdentity, rollupGroupKeys, rollupGroupOf, rollupGroupsToRecount, rollupSignature } from '../schema/rollupSpec';
import type { RollupGroupValues, RollupSpec } from '../schema/rollupSpec';

/**
 * O RAZÃO dos rollups (#62): cada registro guarda, por rollup, quanto ele contribui e para qual grupo, e o
 * grupo é a soma das contribuições.
 *
 * Existe porque a soma pelo banco não serve: a agregação `sum` do Firestore com igualdades exige um índice
 * composto POR ROLLUP (o teste em dev o provou — a contagem dispensa, a soma não), e índice não nasce fora do
 * `firestore.indexes.json`. Reler o grupo a cada gravação custaria o tamanho dele. O razão custa O(1): a
 * transação lê o registro COMO ESTÁ AGORA, a contribuição gravada e os grupos tocados, desconta a antiga e
 * soma a nova.
 *
 * Partir do registro atual, e não do evento, é o que dá as garantias: a entrega dupla encontra a contribuição
 * já igual ao registro e não faz nada; duas gravações fora de ordem terminam no estado do registro, não no do
 * último evento; o registro que muda de mês sai de um grupo e entra no outro na mesma transação.
 */

/** O que um registro soma a um grupo: o id do grupo, as chaves dele e o valor de cada medida. */
export interface RollupContribution {
  group: string;
  /** As chaves do grupo pelo nome — no rollup separado por raiz, também `visibilityRoot` (#103). */
  keys: Record<string, string | number | boolean | null>;
  values: Record<string, number>;
}

export interface RollupGroupState {
  keys: Record<string, string | number | boolean | null>;
  values: Record<string, number>;
  /** Quantos registros contribuem — o grupo sem nenhum é apagado. */
  count: number;
}

/** O rollup como o razão o enxerga: a declaração e onde ela mora. */
export interface RollupLedgerTarget {
  collection: string;
  rollup: RollupSpec;
  signatureHash: string;
}

const digest = (text: string, length: number): string =>
  createHash('sha256').update(text).digest('hex').slice(0, length);

/** Resumo da assinatura que vai em cada grupo e contribuição — o JSON inteiro repetido seria só peso. */
export const rollupSignatureHash = (rollup: RollupSpec): string => digest(rollupSignature(rollup), 16);

export const rollupLedgerTarget = (collection: string, rollup: RollupSpec): RollupLedgerTarget => ({
  collection,
  rollup,
  signatureHash: rollupSignatureHash(rollup),
});

/**
 * O id de um grupo. Um resumo, e não os valores por extenso: um valor pode ter `/`, que o Firestore não
 * aceita num id, e quatro textos longos passariam do teto de tamanho dele.
 */
export const rollupGroupId = (target: RollupLedgerTarget, values: RollupGroupValues): string =>
  digest(JSON.stringify([target.collection, target.rollup.name, target.signatureHash, rollupGroupIdentity(values)]), 40);

/** O id da contribuição de um registro — um por (rollup, assinatura, registro). */
export const rollupContributionId = (target: RollupLedgerTarget, recordId: string): string =>
  digest(JSON.stringify([target.collection, target.rollup.name, target.signatureHash, recordId]), 40);

/** Só número conta numa soma — o mesmo que o kernel grava em `number` e `currency`. */
const numberOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** A contribuição que o registro TEM de ter agora; `null` quando ele não existe ou fica fora do rollup. */
export const contributionOf = (
  target: RollupLedgerTarget,
  data: Record<string, unknown> | null,
): RollupContribution | null => {
  if (!data) return null;
  const values = rollupGroupOf(target.rollup, data);
  if (!values) return null;
  return {
    group: rollupGroupId(target, values),
    keys: rollupGroupKeys(target.rollup, values),
    values: Object.fromEntries(target.rollup.measures.map((measure) => [
      measure.key,
      measure.op === 'count' ? 1 : numberOf(data[measure.field ?? '']),
    ])),
  };
};

const sameContribution = (left: RollupContribution | null, right: RollupContribution | null): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

export interface RollupLedgerInput {
  /** Os registros, como estão agora (`null` = não existe mais). */
  records: ReadonlyArray<{ id: string; data: Record<string, unknown> | null }>;
  /** A contribuição gravada de cada registro, pelo id do registro. */
  stored: ReadonlyMap<string, RollupContribution | null>;
}

/** Os grupos que a transação precisa ler: o de antes e o de depois de cada registro que mudou. */
export const ledgerGroupsTouched = (target: RollupLedgerTarget, input: RollupLedgerInput): string[] => {
  const touched = new Set<string>();
  for (const record of input.records) {
    const before = input.stored.get(record.id) ?? null;
    const after = contributionOf(target, record.data);
    if (sameContribution(before, after)) continue;
    if (before) touched.add(before.group);
    if (after) touched.add(after.group);
  }
  return [...touched];
};

export interface RollupLedgerPlan {
  /** Contribuições a regravar (`null` = apagar). */
  contributions: Array<{ recordId: string; next: RollupContribution | null }>;
  /** Grupos a regravar (`null` = apagar: não sobrou registro nenhum). */
  groups: Array<{ id: string; next: RollupGroupState | null }>;
}

/**
 * O que gravar: para cada registro cuja contribuição mudou, desconta a antiga do grupo dela e soma a nova no
 * grupo novo. Os valores ASSENTAM a cada passo nas casas dos operandos (`addDecimal`): um saldo mantido por
 * somas e subtrações não pode acumular o resíduo binário — 10,55 menos 10,25 é 0,3, e não 0,300000000000001.
 */
export const planRollupLedger = (
  target: RollupLedgerTarget,
  input: RollupLedgerInput,
  groups: ReadonlyMap<string, RollupGroupState | null>,
): RollupLedgerPlan => {
  const next = new Map<string, RollupGroupState | null>(groups);
  const contributions: RollupLedgerPlan['contributions'] = [];
  const changed = new Set<string>();

  const apply = (contribution: RollupContribution, sign: 1 | -1): void => {
    const current = next.get(contribution.group) ?? { keys: contribution.keys, values: {}, count: 0 };
    const values: Record<string, number> = {};
    for (const measure of target.rollup.measures) {
      values[measure.key] = addDecimal(current.values[measure.key] ?? 0, sign * (contribution.values[measure.key] ?? 0));
    }
    next.set(contribution.group, { keys: current.keys, values, count: current.count + sign });
    changed.add(contribution.group);
  };

  for (const record of input.records) {
    const before = input.stored.get(record.id) ?? null;
    const after = contributionOf(target, record.data);
    if (sameContribution(before, after)) continue;
    if (before) apply(before, -1);
    if (after) apply(after, 1);
    contributions.push({ recordId: record.id, next: after });
  }

  return {
    contributions,
    groups: [...changed].map((id) => {
      const state = next.get(id) ?? null;
      return { id, next: state && state.count > 0 ? state : null };
    }),
  };
};

/**
 * A gravação que o razão não precisa nem olhar: só contabilidade, com a raiz no lugar. A troca do carimbo
 * também é contabilidade — a propagação e o preenchimento da #66 a gravam sozinha —, mas no rollup separado
 * por raiz (#103) ela MUDA o grupo do registro: ignorada, o total ficaria parado na carteira de antes.
 */
export const ledgerIgnoresWrite = (
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): boolean =>
  isBookkeepingWrite(before, after)
  && JSON.stringify(before?.[ROLLUP_ROOT_KEY] ?? null) === JSON.stringify(after?.[ROLLUP_ROOT_KEY] ?? null);

// ─── Serviço ─────────────────────────────────────────────────────────────────

export interface RollupLedgerDeps {
  screenProvider: IScreenDefinitionProvider;
  rollupRepository: IRollupRepository;
}

/** Leva o razão de um rollup ao estado ATUAL dos registros — vivo (um) ou preenchimento (uma página). */
export const applyRollupLedger = (
  repository: IRollupRepository,
  tenantId: string,
  target: RollupLedgerTarget,
  recordIds: readonly string[],
) =>
  repository.applyLedger(tenantId, target, recordIds, {
    touched: (input) => ledgerGroupsTouched(target, input),
    plan: (input, groups) => planRollupLedger(target, input, groups),
    contributionId: (recordId) => rollupContributionId(target, recordId),
  });

/**
 * Atualiza os rollups da coleção quando um registro muda, venha a gravação de onde vier — é o gatilho do
 * documento que chama. O evento só decide SE vale abrir a transação (a gravação que não mexe em grupo nem em
 * medida não paga nada); o que se grava sai do registro como está agora.
 *
 * A falha SOBE: o gatilho tem `retry`, e refazer é seguro — o razão já igual ao registro não muda nada.
 */
export const updateRollupsForRecordChange = async (
  tenantId: string,
  collection: string,
  recordId: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  deps: RollupLedgerDeps,
): Promise<number> => {
  const ctx = await deps.screenProvider.getSchemaContext(tenantId);
  const touched = (ctx.screens.get(collection)?.rollups ?? [])
    .filter((rollup) => rollupGroupsToRecount(rollup, before, after).length > 0);
  // Uma transação por rollup, TODAS ao mesmo tempo (#104). Em série, o tempo de uma gravação crescia com o
  // número de rollups da tela — e numa rajada era esse tempo, multiplicado, que empurrava as entregas para
  // o abandono. Numa transação só, o grupo disputado de um rollup faria refazer todos os outros: cada uma
  // lê e grava documentos só dela, e a disputa fica onde está.
  const results = await Promise.allSettled(touched.map((rollup) =>
    applyRollupLedger(deps.rollupRepository, tenantId, rollupLedgerTarget(collection, rollup), [recordId])));
  // As que deram certo ficam: o `retry` refaz a entrega inteira, e o razão já igual ao registro não muda nada.
  const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failed) throw failed.reason;
  return touched.length;
};
