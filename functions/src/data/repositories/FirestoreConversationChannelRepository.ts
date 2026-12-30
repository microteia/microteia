import { randomBytes } from 'node:crypto';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import type {
  ConversationChannelSecrets,
  IConversationChannelRepository,
  StoredConversationChannel,
} from '../../domain/repositories/IConversationRepository';
import { CONVERSATION_CHANNELS_COLLECTION, CONVERSATION_TRANSPORTS } from '../../domain/schema/conversation/conversation';

const SECRET_DOC = 'current';
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const time = (value: unknown): number | null => (typeof value === 'number' ? value : null);

export class FirestoreConversationChannelRepository implements IConversationChannelRepository {
  constructor(private readonly db: Firestore) {}

  private channels(tenantId: string) {
    return this.db.collection('tenants').doc(tenantId).collection(CONVERSATION_CHANNELS_COLLECTION);
  }

  private map(tenantId: string, snap: DocumentSnapshot): StoredConversationChannel | null {
    const data = snap.data();
    if (!data || data.removed === true) return null;
    return {
      tenantId,
      id: snap.id,
      settings: {
        name: text(data.name),
        transport: CONVERSATION_TRANSPORTS.find((one) => one === data.transport) ?? CONVERSATION_TRANSPORTS[0],
        phoneNumberId: text(data.phoneNumberId),
        accountId: text(data.accountId),
        enabled: data.enabled !== false,
      },
      displayPhone: text(data.displayPhone) || null,
      verifyToken: text(data.verifyToken),
      hasAccessToken: data.hasAccessToken === true,
      hasAppSecret: data.hasAppSecret === true,
      lastReceivedAt: time(data.lastReceivedAt),
      accessTokenExpiresAt: time(data.accessTokenExpiresAt),
      credentialRefusedAt: time(data.credentialRefusedAt),
    };
  }

  async list(tenantId: string): Promise<StoredConversationChannel[]> {
    const snap = await this.channels(tenantId).get();
    return snap.docs.map((doc) => this.map(tenantId, doc)).filter((one): one is StoredConversationChannel => one !== null);
  }

  async get(tenantId: string, id: string): Promise<StoredConversationChannel | null> {
    return this.map(tenantId, await this.channels(tenantId).doc(id).get());
  }

  async secrets(tenantId: string, id: string): Promise<ConversationChannelSecrets | null> {
    const data = (await this.channels(tenantId).doc(id).collection('secrets').doc(SECRET_DOC).get()).data();
    return data ? { accessToken: text(data.accessToken), appSecret: text(data.appSecret) } : null;
  }

  async save(input: Parameters<IConversationChannelRepository['save']>[0]): Promise<string> {
    const ref = input.id ? this.channels(input.tenantId).doc(input.id) : this.channels(input.tenantId).doc();
    const batch = this.db.batch();
    batch.set(ref, {
      ...input.settings,
      ...(input.id ? {} : { verifyToken: randomBytes(24).toString('hex'), createdAt: input.now }),
      ...(input.accessToken !== null ? { hasAccessToken: true, accessTokenExpiresAt: null, credentialRefusedAt: null } : {}),
      ...(input.appSecret !== null ? { hasAppSecret: true } : {}),
      updatedAt: input.now,
      updatedBy: input.actorId,
    }, { merge: true });
    if (input.accessToken !== null || input.appSecret !== null) {
      batch.set(ref.collection('secrets').doc(SECRET_DOC), {
        ...(input.accessToken !== null ? { accessToken: input.accessToken } : {}),
        ...(input.appSecret !== null ? { appSecret: input.appSecret } : {}),
      }, { merge: true });
    }
    await batch.commit();
    return ref.id;
  }

  async markVerified(tenantId: string, id: string, line: { displayPhone: string | null; accessTokenExpiresAt: number | null }): Promise<void> {
    await this.channels(tenantId).doc(id).update({ ...line, credentialRefusedAt: null });
  }

  async markCredentialRefused(tenantId: string, id: string, accessToken: string, now: number): Promise<void> {
    const ref = this.channels(tenantId).doc(id);
    await this.db.runTransaction(async (transaction) => {
      const [channel, secret] = await transaction.getAll(ref, ref.collection('secrets').doc(SECRET_DOC));
      if (time(channel.data()?.credentialRefusedAt) !== null || text(secret.data()?.accessToken) !== accessToken) return;
      transaction.update(ref, { credentialRefusedAt: now });
    });
  }

  async touchReceived(tenantId: string, id: string, now: number): Promise<void> {
    await this.channels(tenantId).doc(id).update({ lastReceivedAt: now });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    const ref = this.channels(tenantId).doc(id);
    await ref.collection('secrets').doc(SECRET_DOC).delete();
    await ref.update({ removed: true, enabled: false, hasAccessToken: false, hasAppSecret: false, verifyToken: '' });
  }

  async tenantIds(): Promise<string[]> {
    const snap = await this.db.collectionGroup(CONVERSATION_CHANNELS_COLLECTION).select().get();
    return [...new Set(snap.docs.map((doc) => doc.ref.parent.parent?.id).filter((id): id is string => typeof id === 'string'))];
  }
}
