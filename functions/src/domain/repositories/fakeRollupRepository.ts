import type { IRollupRepository, RollupContribution, RollupGroupState, RollupLedgerKind } from './IRollupRepository';

interface StoredLedgerDoc<T> {
  collection: string;
  rollup: string;
  signature: string;
  state: T;
}

/**
 * O razão em memória, para teste: faz o que a transação faz — lê os registros, as contribuições e os grupos
 * tocados, e grava o plano —, sem Firestore. `records` é o banco dos registros, que o teste muda à vontade.
 */
export const fakeRollupRepository = (records: Map<string, Record<string, unknown>>) => {
  const groups = new Map<string, StoredLedgerDoc<RollupGroupState>>();
  const contributions = new Map<string, StoredLedgerDoc<RollupContribution>>();
  const transactions: string[][] = [];

  const store = (kind: RollupLedgerKind) => (kind === 'groups' ? groups : contributions) as Map<string, StoredLedgerDoc<unknown>>;

  const repository: IRollupRepository = {
    applyLedger: async (_tenantId, target, recordIds, planner) => {
      transactions.push([...recordIds]);
      const input = {
        records: recordIds.map((id) => ({ id, data: records.get(id) ?? null })),
        stored: new Map(recordIds.map((id) => [id, contributions.get(planner.contributionId(id))?.state ?? null])),
      };
      const read = new Map(planner.touched(input).map((id) => [id, groups.get(id)?.state ?? null]));
      const plan = planner.plan(input, read);
      const identity = { collection: target.collection, rollup: target.rollup.name, signature: target.signatureHash };
      for (const group of plan.groups) {
        if (group.next) groups.set(group.id, { ...identity, state: group.next });
        else groups.delete(group.id);
      }
      for (const contribution of plan.contributions) {
        const id = planner.contributionId(contribution.recordId);
        if (contribution.next) contributions.set(id, { ...identity, state: contribution.next });
        else contributions.delete(id);
      }
      return plan;
    },
    listLedger: async (_tenantId, kind, collection, afterId, limit) =>
      [...store(kind).entries()]
        .filter(([, doc]) => doc.collection === collection)
        .sort(([left], [right]) => left.localeCompare(right))
        .filter(([id]) => !afterId || id > afterId)
        .slice(0, limit)
        .map(([id, doc]) => ({ id, rollup: doc.rollup, signatureHash: doc.signature })),
    deleteLedger: async (_tenantId, kind, ids) => {
      for (const id of ids) store(kind).delete(id);
    },
  };

  /** Os grupos de um rollup, pela identidade das chaves (`a|b`), com a contagem junto das medidas. */
  const groupsOf = (rollup: string): Record<string, Record<string, number>> =>
    Object.fromEntries([...groups.values()]
      .filter((doc) => doc.rollup === rollup)
      .map((doc) => [Object.values(doc.state.keys).join('|'), { ...doc.state.values, count: doc.state.count }]));

  return { repository, groups, contributions, transactions, groupsOf };
};
