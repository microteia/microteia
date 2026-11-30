import { AggregateField, FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { AggregateSpec, DocumentData, Firestore, Query } from 'firebase-admin/firestore';
import type {
  IRollupReader,
  IRollupRepository,
  RollupGroupRef,
  RollupGroupRow,
  RollupRecountOutcome,
  RollupStoredGroup,
} from '../../domain/repositories/IRollupRepository';
import { readAggregateBackfillState } from '../../domain/schema/aggregateBackfill';
import type { AggregateBackfillState } from '../../domain/schema/aggregateBackfill';
import { settleDecimal } from '../../domain/schema/decimalPrecision';
import { RECORD_ROLLUPS_COLLECTION, ROLLUP_BACKFILL_COLLECTION } from '../../domain/schema/rollupSpec';
import type { RollupMeasure } from '../../domain/schema/rollupSpec';

/** Do mais velho para o mais novo, até o nanossegundo: dois instantes no mesmo milissegundo não empatam. */
const isAfter = (left: Timestamp, right: Timestamp): boolean =>
  left.seconds !== right.seconds ? left.seconds > right.seconds : left.nanoseconds > right.nanoseconds;

const settleNullable = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? settleDecimal(value) : null;

export class FirebaseRollupRepository implements IRollupRepository, IRollupReader {
  constructor(private readonly db: Firestore) {}

  private groups(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/${RECORD_ROLLUPS_COLLECTION}`);
  }

  async recountGroup(
    tenantId: string,
    group: RollupGroupRef,
    filters: ReadonlyArray<{ path: string; value: string | number | boolean }>,
    measures: readonly RollupMeasure[],
    pass?: number,
  ): Promise<RollupRecountOutcome> {
    let query: Query<DocumentData> = this.db.collection(`tenants/${tenantId}/${group.collection}`);
    for (const filter of filters) query = query.where(new FieldPath(filter.path), '==', filter.value);

    // Apelidos posicionais: a chave da medida é do autor, e o apelido de uma agregação tem regras de nome
    // que ela não precisa conhecer.
    const spec: AggregateSpec = { records: AggregateField.count() };
    measures.forEach((measure, index) => {
      if (measure.op === 'count' || !measure.field) return;
      spec[`m${index}`] = AggregateField.sum(new FieldPath(measure.field));
    });

    const snapshot = await query.aggregate(spec).get();
    const data = snapshot.data() as Record<string, unknown>;
    const count = typeof data.records === 'number' ? data.records : 0;
    const values = Object.fromEntries(measures.map((measure, index) => [
      measure.key,
      // A soma de nenhum registro é zero — a mesma regra do agregado de campo.
      measure.op === 'count' ? count : settleNullable(data[`m${index}`]) ?? 0,
    ]));
    const readTime = snapshot.readTime;

    const ref = this.groups(tenantId).doc(group.id);
    return this.db.runTransaction(async (tx): Promise<RollupRecountOutcome> => {
      const current = await tx.get(ref);
      const asOf = current.exists ? current.get('asOf') : undefined;
      if (asOf instanceof Timestamp && !isAfter(readTime, asOf)) {
        // Uma recontagem mais nova já está gravada. A marca da passada ainda vale: o grupo está certo.
        if (pass !== undefined) tx.update(ref, { pass });
        return 'stale';
      }
      // O grupo que ficou vazio continua como LÁPIDE, com o instante dele: apagar o documento deixaria uma
      // recontagem mais velha, ainda em voo, gravar por cima o número de antes.
      tx.set(ref, {
        collection: group.collection,
        rollup: group.rollup,
        signature: group.signatureHash,
        keys: Object.fromEntries(group.groupBy.map((key, index) => [key, group.values[index]])),
        values,
        count,
        empty: count === 0,
        asOf: readTime,
        updatedAt: FieldValue.serverTimestamp(),
        ...(pass !== undefined ? { pass } : {}),
      }, { merge: pass === undefined });
      return 'written';
    });
  }

  async passesOf(tenantId: string, ids: readonly string[]): Promise<Map<string, number | null>> {
    const passes = new Map<string, number | null>();
    if (ids.length === 0) return passes;
    const snapshots = await this.db.getAll(...ids.map((id) => this.groups(tenantId).doc(id)));
    for (const snapshot of snapshots) {
      const pass = snapshot.exists ? snapshot.get('pass') : undefined;
      passes.set(snapshot.id, typeof pass === 'number' ? pass : null);
    }
    return passes;
  }

  async listGroups(
    tenantId: string,
    collection: string,
    afterId: string | null,
    limit: number,
  ): Promise<RollupStoredGroup[]> {
    // Igualdade num campo e ordem pelo id: servida pelo índice de campo único, sem índice composto.
    let query = this.groups(tenantId)
      .where('collection', '==', collection)
      .orderBy(FieldPath.documentId())
      .limit(limit);
    if (afterId) query = query.startAfter(afterId);
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        rollup: typeof data.rollup === 'string' ? data.rollup : '',
        signatureHash: typeof data.signature === 'string' ? data.signature : '',
        empty: data.empty === true,
        asOfMs: data.asOf instanceof Timestamp ? data.asOf.toMillis() : 0,
      };
    });
  }

  async deleteGroups(tenantId: string, ids: readonly string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += 400) {
      const batch = this.db.batch();
      for (const id of ids.slice(start, start + 400)) batch.delete(this.groups(tenantId).doc(id));
      await batch.commit();
    }
  }

  async readGroups(
    tenantId: string,
    query: {
      collection: string;
      rollup: string;
      signatureHash: string;
      filters: ReadonlyArray<{ path: string; value: string | number | boolean }>;
      limit: number;
    },
  ): Promise<RollupGroupRow[]> {
    let read: Query<DocumentData> = this.groups(tenantId)
      .where('collection', '==', query.collection)
      .where('rollup', '==', query.rollup)
      .where('signature', '==', query.signatureHash)
      .where('empty', '==', false);
    for (const filter of query.filters) read = read.where(new FieldPath('keys', filter.path), '==', filter.value);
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
