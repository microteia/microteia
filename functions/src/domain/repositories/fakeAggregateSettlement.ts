import type {
  AggregateClaimRef,
  IAggregateSettlementRepository,
  StaleAggregateClaim,
} from './IAggregateSettlementRepository';
import { AGGREGATE_ENGINE_ACTOR } from '../schema/aggregateBackfill';

interface FakeClaim {
  ref: AggregateClaimRef;
  token: string;
  claimedAt: Date;
}

export interface FakeAggregateSettlement extends IAggregateSettlementRepository {
  /** Os pais, mudados pela gravação como o banco mudaria. */
  parents: Record<string, Record<string, unknown>>;
  writes: { id: string; data: Record<string, unknown> }[];
  claims: Map<string, FakeClaim>;
}

const claimKey = (ref: AggregateClaimRef): string => `${ref.tenantId}/${ref.table}/${ref.parentId}:${ref.from}`;

/** A marca e a gravação condicional em memória, com a mesma regra da transação do Firestore. */
export const fakeAggregateSettlement = (
  parents: Record<string, Record<string, unknown>>,
): FakeAggregateSettlement => {
  const writes: FakeAggregateSettlement['writes'] = [];
  const claims = new Map<string, FakeClaim>();
  let issued = 0;

  return {
    parents,
    writes,
    claims,
    claim: async (ref, at) => {
      issued += 1;
      const token = `token-${issued}`;
      claims.set(claimKey(ref), { ref, token, claimedAt: at });
      return token;
    },
    settle: async (ref, _collection, token, patchFor) => {
      const claim = claims.get(claimKey(ref));
      if (!claim || claim.token !== token) return 'superseded';
      claims.delete(claimKey(ref));
      const parent = parents[ref.parentId];
      if (!parent) return 'missing';
      const payload = patchFor(parent);
      if (!payload) return 'unchanged';
      const data = { ...payload, updatedBy: AGGREGATE_ENGINE_ACTOR };
      writes.push({ id: ref.parentId, data });
      parents[ref.parentId] = { ...parent, ...data };
      return 'written';
    },
    listStale: async (claimedBefore, limit) => {
      const stale: StaleAggregateClaim[] = [...claims.values()]
        .filter((claim) => claim.claimedAt.getTime() <= claimedBefore.getTime())
        .sort((a, b) => a.claimedAt.getTime() - b.claimedAt.getTime())
        .map((claim) => ({ ...claim.ref, token: claim.token }));
      return stale.slice(0, limit);
    },
    release: async (ref, token) => {
      if (claims.get(claimKey(ref))?.token === token) claims.delete(claimKey(ref));
    },
  };
};
