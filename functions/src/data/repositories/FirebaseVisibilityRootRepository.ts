import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { VISIBILITY_ROOT_FIELD, VISIBILITY_ROOT_JOBS_COLLECTION } from '../../domain/schema/memberVisibility';
import {
  readVisibilityRootJob,
  type IVisibilityRootRepository,
  type VisibilityRootJob,
  type VisibilityRootRecord,
} from '../../domain/services/visibilityRootBackfill';
import { encodeRecordVersion } from './FirebaseRecordSearchRepository';

const NOT_FOUND = 5;
const FAILED_PRECONDITION = 9;

const decodeVersion = (version: string): Timestamp | null => {
  const [seconds, nanoseconds] = version.split(':').map(Number);
  return Number.isInteger(seconds) && Number.isInteger(nanoseconds) ? new Timestamp(seconds, nanoseconds) : null;
};

const errorCode = (error: unknown): number | string | undefined => (error as { code?: number | string } | null)?.code;

export class FirebaseVisibilityRootRepository implements IVisibilityRootRepository {
  constructor(private readonly db: Firestore) {}

  private records(tenantId: string, collection: string) {
    return this.db.collection(`tenants/${tenantId}/${collection}`);
  }

  private jobs(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/${VISIBILITY_ROOT_JOBS_COLLECTION}`);
  }

  async scanPage(tenantId: string, collection: string, afterId: string | null, limit: number): Promise<VisibilityRootRecord[]> {
    let query = this.records(tenantId, collection).orderBy(FieldPath.documentId()).limit(limit);
    if (afterId) query = query.startAfter(afterId);
    const snapshot = await query.get();
    return snapshot.docs.map((doc) => ({
      id: doc.id,
      data: (doc.data() ?? {}) as Record<string, unknown>,
      version: encodeRecordVersion(doc.updateTime),
    }));
  }

  async writeRoot(tenantId: string, collection: string, record: VisibilityRootRecord, value: string | null): Promise<boolean> {
    const ref = this.records(tenantId, collection).doc(record.id);
    const change = { [VISIBILITY_ROOT_FIELD]: value ?? FieldValue.delete() };
    const version = decodeVersion(record.version);
    try {
      // `update` com a versão lida: o registro alterado no meio já foi carimbado por quem o gravou, e o
      // apagado não renasce como um documento só com o carimbo.
      if (version) await ref.update(change, { lastUpdateTime: version });
      else await ref.update(change);
      return true;
    } catch (error) {
      const code = errorCode(error);
      if (code === NOT_FOUND || code === 'not-found' || code === FAILED_PRECONDITION || code === 'failed-precondition') {
        return false;
      }
      throw error;
    }
  }

  async getJob(tenantId: string, collection: string): Promise<VisibilityRootJob | null> {
    const snapshot = await this.jobs(tenantId).doc(collection).get();
    return snapshot.exists ? readVisibilityRootJob(snapshot.data() ?? {}) : null;
  }

  async listJobs(tenantId: string): Promise<Map<string, VisibilityRootJob>> {
    const snapshot = await this.jobs(tenantId).get();
    return new Map(snapshot.docs.map((doc) => [doc.id, readVisibilityRootJob(doc.data())]));
  }

  async updateJob(
    tenantId: string,
    collection: string,
    mutate: (current: VisibilityRootJob | null) => VisibilityRootJob | null,
  ): Promise<VisibilityRootJob | null> {
    const ref = this.jobs(tenantId).doc(collection);
    return this.db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      const next = mutate(snapshot.exists ? readVisibilityRootJob(snapshot.data() ?? {}) : null);
      if (next) tx.set(ref, { ...next });
      return next;
    });
  }
}
