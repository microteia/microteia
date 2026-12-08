import type { AggregateBackfillState } from '../schema/aggregateBackfill';
import type { RollupLedgerPlan, RollupLedgerTarget } from '../services/rollupLedger';
import type { RollupContribution, RollupGroupState, RollupLedgerInput } from '../services/rollupLedger';

/** O que o razão faz dentro da transação: quais grupos ler, e o que gravar depois de lê-los. */
export interface RollupLedgerPlanner {
  touched: (input: RollupLedgerInput) => string[];
  plan: (input: RollupLedgerInput, groups: ReadonlyMap<string, RollupGroupState | null>) => RollupLedgerPlan;
  contributionId: (recordId: string) => string;
}

/** Um documento do razão como está gravado — o que a limpeza precisa para decidir se ele ainda vale. */
export interface RollupLedgerEntry {
  id: string;
  rollup: string;
  signatureHash: string;
}

export type RollupLedgerKind = 'groups' | 'contributions';

/**
 * O razão dos rollups: os grupos em `record_rollups` e as contribuições em `rollup_contributions`.
 *
 * `applyLedger` é a ÚNICA forma de mudar um e outro: numa transação, lê os registros como estão agora, as
 * contribuições gravadas e os grupos tocados, e grava o que o planejador (domínio) decidiu. É o que deixa duas
 * gravações concorrentes do mesmo grupo se encontrarem no documento em vez de pisarem uma na outra.
 */
export interface IRollupRepository {
  applyLedger: (
    tenantId: string,
    target: RollupLedgerTarget,
    recordIds: readonly string[],
    planner: RollupLedgerPlanner,
  ) => Promise<RollupLedgerPlan>;
  /** Uma página do razão de uma coleção — grupos ou contribuições —, em ordem de id de documento. */
  listLedger: (
    tenantId: string,
    kind: RollupLedgerKind,
    collection: string,
    afterId: string | null,
    limit: number,
  ) => Promise<RollupLedgerEntry[]>;
  deleteLedger: (tenantId: string, kind: RollupLedgerKind, ids: readonly string[]) => Promise<void>;
}

export type { RollupContribution, RollupGroupState };

/** Um grupo como o relatório o lê: as chaves e as medidas. */
export interface RollupGroupRow {
  id: string;
  keys: Record<string, unknown>;
  values: Record<string, unknown>;
}

export type RollupGroupFilter =
  | { path: string; value: string | number | boolean; op?: '==' }
  | { path: string; value: ReadonlyArray<string | number | boolean>; op: 'in' };

/**
 * A LEITURA dos grupos, para o relatório. Separada da escrita porque quem lê é outro caminho (o executor
 * do relatório), e nada ali pode mexer no razão.
 */
export interface IRollupReader {
  /**
   * Os grupos de UM rollup, na assinatura de agora — com as igualdades sobre as chaves do grupo resolvidas no
   * banco. Tudo igualdade e sem agregação: o índice de campo único serve, sem índice composto.
   */
  readGroups: (
    tenantId: string,
    query: {
      collection: string;
      rollup: string;
      signatureHash: string;
      /** `in` pergunta por uma entre até 30 chaves (#86); ausente = igualdade. */
      filters: ReadonlyArray<RollupGroupFilter>;
      limit: number;
      /**
       * A PÁGINA seguinte: os grupos depois deste id, na ordem do id (#126). A ordem é a natural do banco, e
       * por isso o cursor não pede índice composto — só igualdades, como a primeira página.
       */
      afterId?: string | null;
    },
  ) => Promise<RollupGroupRow[]>;
  /** O job do preenchimento da coleção, ou `null` quando nunca houve. */
  readJobState: (tenantId: string, collection: string) => Promise<AggregateBackfillState | null>;
}
