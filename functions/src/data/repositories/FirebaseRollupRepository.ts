import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import type { DocumentData, Firestore, Query } from 'firebase-admin/firestore';
import type {
  IRollupReader,
  IRollupRepository,
  RollupContribution,
  RollupGroupFilter,
  RollupGroupRow,
  RollupGroupState,
  RollupLedgerEntry,
  RollupLedgerKind,
  RollupLedgerPlanner,
} from '../../domain/repositories/IRollupRepository';
import type { RollupLedgerPlan, RollupLedgerTarget } from '../../domain/services/rollupLedger';
import { readAggregateBackfillState } from '../../domain/schema/aggregateBackfill';
import type { AggregateBackfillState } from '../../domain/schema/aggregateBackfill';
import {
  RECORD_ROLLUPS_COLLECTION,
  ROLLUP_BACKFILL_COLLECTION,
  ROLLUP_CONTRIBUTIONS_COLLECTION,
} from '../../domain/schema/rollupSpec';

const asNumbers = (value: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries((value ?? {}) as Record<string, unknown>)
    .map(([key, entry]) => [key, typeof entry === 'number' && Number.isFinite(entry) ? entry : 0]));

const asKeys = (value: unknown): Record<string, string | number | boolean | null> =>
  (value ?? {}) as Record<string, string | number | boolean | null>;

export class FirebaseRollupRepository implements IRollupRepository, IRollupReader {
  constructor(private readonly db: Firestore) {}

  private groups(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/${RECORD_ROLLUPS_COLLECTION}`);
  }

  private contributions(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/${ROLLUP_CONTRIBUTIONS_COLLECTION}`);
  }

  private ledger(tenantId: string, kind: RollupLedgerKind) {
    return kind === 'groups' ? this.groups(tenantId) : this.contributions(tenantId);
  }

  async applyLedger(
    tenantId: string,
    target: RollupLedgerTarget,
    recordIds: readonly string[],
    planner: RollupLedgerPlanner,
  ): Promise<RollupLedgerPlan> {
    if (recordIds.length === 0) return { contributions: [], groups: [] };
    const records = this.db.collection(`tenants/${tenantId}/${target.collection}`);
    return this.db.runTransaction(async (tx) => {
      // Todas as leituras antes de qualquer gravação, como a transação exige.
      const recordSnaps = await tx.getAll(...recordIds.map((id) => records.doc(id)));
      const contributionSnaps = await tx.getAll(
        ...recordIds.map((id) => this.contributions(tenantId).doc(planner.contributionId(id))),
      );

      const input = {
        records: recordSnaps.map((snap) => ({ id: snap.id, data: snap.exists ? (snap.data() as Record<string, unknown>) : null })),
        stored: new Map(contributionSnaps.map((snap, index): [string, RollupContribution | null] => {
          const data = snap.exists ? snap.data() : undefined;
          return [recordIds[index], data
            ? { group: String(data.group ?? ''), keys: asKeys(data.keys), values: asNumbers(data.values) }
            : null];
        })),
      };

      const touched = planner.touched(input);
      const groupSnaps = touched.length > 0 ? await tx.getAll(...touched.map((id) => this.groups(tenantId).doc(id))) : [];
      const groups = new Map(groupSnaps.map((snap): [string, RollupGroupState | null] => {
        const data = snap.exists ? snap.data() : undefined;
        return [snap.id, data
          ? { keys: asKeys(data.keys), values: asNumbers(data.values), count: typeof data.count === 'number' ? data.count : 0 }
          : null];
      }));

      const plan = planner.plan(input, groups);
      const identity = { collection: target.collection, rollup: target.rollup.name, signature: target.signatureHash };
      for (const group of plan.groups) {
        const ref = this.groups(tenantId).doc(group.id);
        if (!group.next) tx.delete(ref);
        else tx.set(ref, { ...identity, keys: group.next.keys, values: group.next.values, count: group.next.count, updatedAt: FieldValue.serverTimestamp() });
      }
      for (const contribution of plan.contributions) {
        const ref = this.contributions(tenantId).doc(planner.contributionId(contribution.recordId));
        if (!contribution.next) tx.delete(ref);
        else tx.set(ref, { ...identity, recordId: contribution.recordId, ...contribution.next });
      }
      return plan;
    });
  }

  async listLedger(
    tenantId: string,
    kind: RollupLedgerKind,
    collection: string,
    afterId: string | null,
    limit: number,
  ): Promise<RollupLedgerEntry[]> {
    // Igualdade num campo e ordem pelo id: servida pelo índice de campo único, sem índice composto.
    let query = this.ledger(tenantId, kind)
      .where('collection', '==', collection)
      .orderBy(FieldPath.documentId())
      .limit(limit);
    if (afterId) query = query.startAfter(afterId);
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => ({
      id: doc.id,
      rollup: typeof doc.get('rollup') === 'string' ? doc.get('rollup') : '',
      signatureHash: typeof doc.get('signature') === 'string' ? doc.get('signature') : '',
    }));
  }

  async deleteLedger(tenantId: string, kind: RollupLedgerKind, ids: readonly string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += 400) {
      const batch = this.db.batch();
      for (const id of ids.slice(start, start + 400)) batch.delete(this.ledger(tenantId, kind).doc(id));
      await batch.commit();
    }
  }

  async readGroups(
    tenantId: string,
    query: {
      collection: string;
      rollup: string;
      signatureHash: string;
      filters: ReadonlyArray<RollupGroupFilter>;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<RollupGroupRow[]> {
    let read: Query<DocumentData> = this.groups(tenantId)
      .where('collection', '==', query.collection)
      .where('rollup', '==', query.rollup)
      .where('signature', '==', query.signatureHash);
    for (const filter of query.filters) read = read.where(new FieldPath('keys', filter.path), filter.op ?? '==', filter.value);
    // Só igualdades e a ordem do id, que é a de todo índice de campo único: a página seguinte não pede índice.
    read = read.orderBy(FieldPath.documentId());
    if (query.afterId) read = read.startAfter(query.afterId);
    const snapshot = await read.limit(query.limit).get();
    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        keys: (data.keys ?? {}) as Record<string, unknown>,
        values: (data.values ?? {}) as Record<string, unknown>,
      };
    });
  }

  async readJobState(tenantId: string, collection: string): Promise<AggregateBackfillState | null> {
    const snapshot = await this.db.doc(`tenants/${tenantId}/${ROLLUP_BACKFILL_COLLECTION}/${collection}`).get();
    return snapshot.exists ? readAggregateBackfillState(snapshot.data() ?? {}) : null;
  }
}
