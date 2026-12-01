import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import type {
  AggregateClaimRef,
  AggregatePatchFor,
  AggregateSettleOutcome,
  IAggregateSettlementRepository,
  StaleAggregateClaim,
} from '../../domain/repositories/IAggregateSettlementRepository';
import {
  AGGREGATE_CLAIMS_COLLECTION,
  AGGREGATE_CLAIM_PARENTS_COLLECTION,
  AGGREGATE_ENGINE_ACTOR,
} from '../../domain/schema/aggregateBackfill';
import { normalizeFirestoreValue } from '../../domain/services/normalizeFirestoreValue';

const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

export class FirebaseAggregateSettlementRepository implements IAggregateSettlementRepository {
  constructor(private readonly db: Firestore) {}

  private claimDoc(ref: AggregateClaimRef): DocumentReference {
    return this.db.doc(
      `tenants/${ref.tenantId}/${AGGREGATE_CLAIMS_COLLECTION}/${ref.table}/${AGGREGATE_CLAIM_PARENTS_COLLECTION}/${ref.parentId}:${ref.from}`,
    );
  }

  async claim(ref: AggregateClaimRef, at: Date): Promise<string> {
    const token = randomUUID();
    await this.claimDoc(ref).set({ ...ref, token, claimedAt: Timestamp.fromDate(at) });
    return token;
  }

  async settle(
    ref: AggregateClaimRef,
    collection: string,
    token: string,
    patchFor: AggregatePatchFor,
  ): Promise<AggregateSettleOutcome> {
    const claimRef = this.claimDoc(ref);
    const parentRef = this.db.doc(`tenants/${ref.tenantId}/${collection}/${ref.parentId}`);
    return this.db.runTransaction(async (tx) => {
      const [claim, parent] = await tx.getAll(claimRef, parentRef);
      if (!claim.exists || claim.get('token') !== token) return 'superseded';
      tx.delete(claimRef);
      if (!parent.exists) return 'missing';

      const payload = patchFor(normalizeFirestoreValue(parent.data() as Record<string, unknown>));
      if (!payload) return 'unchanged';
      // `merge`, como a gravação de sempre do motor: o patch traz só as folhas que mudaram, e um `update`
      // trocaria o mapa inteiro de um valor objeto pela parte dele que mudou. O pai apagado não renasce
      // porque a existência foi lida nesta mesma transação.
      tx.set(parentRef, { ...payload, updatedBy: AGGREGATE_ENGINE_ACTOR, updatedAt: Timestamp.now() }, { merge: true });
      return 'written';
    });
  }

  async listStale(claimedBefore: Date, limit: number): Promise<StaleAggregateClaim[]> {
    const snapshot = await this.db
      .collectionGroup(AGGREGATE_CLAIM_PARENTS_COLLECTION)
      .where('claimedAt', '<=', Timestamp.fromDate(claimedBefore))
      .orderBy('claimedAt')
      .limit(limit)
      .get();
    return snapshot.docs
      .map((doc) => ({
        tenantId: asText(doc.get('tenantId')),
        table: asText(doc.get('table')),
        parentId: asText(doc.get('parentId')),
        from: asText(doc.get('from')),
        token: asText(doc.get('token')),
      }))
      .filter((claim) => claim.tenantId && claim.table && claim.parentId && claim.from && claim.token);
  }

  async release(ref: AggregateClaimRef, token: string): Promise<void> {
    const claimRef = this.claimDoc(ref);
    await this.db.runTransaction(async (tx) => {
      const claim = await tx.get(claimRef);
      if (claim.exists && claim.get('token') === token) tx.delete(claimRef);
    });
  }
}
