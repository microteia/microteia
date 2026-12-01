/**
 * O pai de um agregado, do ponto de vista de UMA coleção filha. A marca é por par pai × coleção filha,
 * e não só por pai: a invocação que a reivindica recalcula todos os campos que agregam sobre aquela
 * coleção, e não os de outra — com uma marca por pai, o filho de outra coleção tomaria a vez e os
 * campos desta nunca seriam gravados.
 */
export interface AggregateClaimRef {
  tenantId: string;
  /** A tela pai — a chave do mapa de telas, que é a coleção. */
  table: string;
  parentId: string;
  /** A coleção filha cujos agregados esta marca cobre. */
  from: string;
}

/** A marca que ficou para trás: a invocação que a reivindicou morreu e as reentregas acabaram. */
export interface StaleAggregateClaim extends AggregateClaimRef {
  token: string;
}

/**
 * - `written`: a marca era desta invocação e o pai mudou;
 * - `unchanged`: era desta invocação e o pai já estava certo;
 * - `superseded`: outra invocação a reivindicou depois e vai gravar com uma leitura mais nova;
 * - `missing`: o pai não existe mais.
 */
export type AggregateSettleOutcome = 'written' | 'unchanged' | 'superseded' | 'missing';

/** O que muda no pai, calculado sobre o registro como ele está DENTRO da transação. `null` = nada. */
export type AggregatePatchFor = (baseline: Record<string, unknown>) => Record<string, unknown> | null;

export interface IAggregateSettlementRepository {
  /**
   * Grava a marca por cima da que houver e devolve o token dela. Gravação cega, sem transação: a
   * reivindicação que vence é a última a ser gravada, e é isso que se quer — ela consulta os filhos
   * depois.
   */
  claim: (ref: AggregateClaimRef, at: Date) => Promise<string>;
  /**
   * Em UMA transação: se a marca ainda tem este token, grava o pai (sobre a versão dele lida ali
   * mesmo) e apaga a marca. Com outro token, não toca em nada.
   */
  settle: (
    ref: AggregateClaimRef,
    collection: string,
    token: string,
    patchFor: AggregatePatchFor,
  ) => Promise<AggregateSettleOutcome>;
  /** As marcas reivindicadas antes de `claimedBefore`, de todos os escritórios, as mais velhas primeiro. */
  listStale: (claimedBefore: Date, limit: number) => Promise<StaleAggregateClaim[]>;
  /** Apaga a marca se ela ainda tiver este token — o pai que não tem mais o que recalcular. */
  release: (ref: AggregateClaimRef, token: string) => Promise<void>;
}
