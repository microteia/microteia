import type { RollupGroupValues, RollupMeasure } from '../schema/rollupSpec';

/** Um grupo de um rollup: onde ele mora e por quais igualdades se reconta. */
export interface RollupGroupRef {
  /** O id do documento — resumo de (coleção, rollup, assinatura, valores). */
  id: string;
  collection: string;
  rollup: string;
  /** Resumo da assinatura da declaração: grupos de uma declaração anterior não se misturam aos de agora. */
  signatureHash: string;
  groupBy: readonly string[];
  values: RollupGroupValues;
}

/** O grupo como está gravado, só com o que a limpeza precisa para decidir se ele ainda vale. */
export interface RollupStoredGroup {
  id: string;
  rollup: string;
  signatureHash: string;
  /** A última recontagem achou zero registros — o documento ficou como lápide. */
  empty: boolean;
  /** O instante da última recontagem (ms). */
  asOfMs: number;
}

export type RollupRecountOutcome = 'written' | 'stale';

/**
 * Os grupos dos rollups em `tenants/{id}/record_rollups`.
 *
 * `recountGroup` é a ÚNICA forma de mudar um grupo: reconta no banco e grava na mesma chamada, só se a
 * recontagem for mais nova que a gravada. É o que deixa duas recontagens concorrentes do mesmo grupo
 * chegarem em qualquer ordem — a mais velha é descartada, em vez de sobrescrever a mais nova.
 */
export interface IRollupRepository {
  recountGroup: (
    tenantId: string,
    group: RollupGroupRef,
    filters: ReadonlyArray<{ path: string; value: string | number | boolean }>,
    measures: readonly RollupMeasure[],
    pass?: number,
  ) => Promise<RollupRecountOutcome>;
  /** A passada do preenchimento que recontou cada grupo por último; `null` = nenhuma (ou o grupo não existe). */
  passesOf: (tenantId: string, ids: readonly string[]) => Promise<Map<string, number | null>>;
  /** Uma página dos grupos de uma coleção, em ordem de id de documento. */
  listGroups: (
    tenantId: string,
    collection: string,
    afterId: string | null,
    limit: number,
  ) => Promise<RollupStoredGroup[]>;
  deleteGroups: (tenantId: string, ids: readonly string[]) => Promise<void>;
}
