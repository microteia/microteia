import { Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { CreatedAtCandidate, IRecordCreatedAtRepository } from '../../domain/services/recordCreatedAt';
import { encodeRecordVersion } from './FirebaseRecordSearchRepository';

const NOT_FOUND = 5;
const FAILED_PRECONDITION = 9;

const decodeVersion = (version: string): Timestamp | null => {
  const [seconds, nanoseconds] = version.split(':').map(Number);
  return Number.isInteger(seconds) && Number.isInteger(nanoseconds) ? new Timestamp(seconds, nanoseconds) : null;
};

const errorCode = (error: unknown): number | string | undefined => (error as { code?: number | string } | null)?.code;

export class FirebaseRecordCreatedAtRepository implements IRecordCreatedAtRepository {
  constructor(private readonly db: Firestore) {}

  async stampCreatedAt(tenantId: string, collection: string, record: CreatedAtCandidate, createdAt: Date): Promise<string | null> {
    const ref = this.db.doc(`tenants/${tenantId}/${collection}/${record.id}`);
    const version = decodeVersion(record.version);
    // Sem a versão não há como saber se a data ainda falta: gravar às cegas poderia sobrescrever a de
    // quem gravou no meio.
    if (!version) return null;
    try {
      const result = await ref.update({ createdAt: Timestamp.fromDate(createdAt) }, { lastUpdateTime: version });
      return encodeRecordVersion(result.writeTime);
    } catch (error) {
      const code = errorCode(error);
      if (code === NOT_FOUND || code === 'not-found' || code === FAILED_PRECONDITION || code === 'failed-precondition') {
        return null;
      }
      throw error;
    }
  }
}
