import { createHash } from 'node:crypto';
import type { DocumentData, DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';
import type {
  AppendResult,
  ContactIdentityPatch,
  ConversationContact,
  DecideThread,
  IConversationMediaStore,
  IConversationRepository,
  InboundRecord,
  QueuedConversationEvent,
  StoredConversationChannel,
  TransitionResult,
} from '../../domain/repositories/IConversationRepository';
import type { ConversationAddress, InboundConversationMessage } from '../../domain/repositories/IConversationTransport';
import type {
  ConversationAuthor,
  ConversationDeliveryStatus,
  ConversationMedia,
  ConversationMessage,
  ConversationThread,
} from '../../domain/schema/conversation/conversation';
import {
  CONVERSATION_CONTACTS_COLLECTION,
  CONVERSATION_EVENTS_COLLECTION,
  CONVERSATION_MERGE_MAX_MESSAGES,
  CONVERSATION_MESSAGES_SUBCOLLECTION,
  CONVERSATION_REFS_COLLECTION,
  CONVERSATION_THREADS_COLLECTION,
  conversationPreview,
  furthestDelivery,
  isOpenThread,
} from '../../domain/schema/conversation/conversation';
import { parseConversationChoice, routeInbound } from '../../domain/services/conversations/conversationRouting';

const BATCH_LIMIT = 400;

const digest = (...parts: readonly string[]): string =>
  createHash('sha256').update(parts.join('\u0000'), 'utf8').digest('hex').slice(0, 40);

/** `ALREADY_EXISTS`: o `create` perdeu para a entrega igual. */
const alreadyExists = (error: unknown): boolean => (error as { code?: unknown })?.code === 6;

/** Quem usa nome de usuário esconde o telefone, e por isso o id do transporte vem primeiro. */
const contactIdOf = (channelId: string, address: ConversationAddress): string =>
  digest(channelId, address.userId ?? address.phone ?? '');

interface MessageRef {
  threadId: string;
  messageId: string;
}

const threadOf = (id: string, data: DocumentData): ConversationThread => ({ ...(data as Omit<ConversationThread, 'id'>), id });
const contactOf = (id: string, data: DocumentData): ConversationContact => ({ ...(data as Omit<ConversationContact, 'id'>), id });
const messageOf = (id: string, data: DocumentData): ConversationMessage => ({ ...(data as Omit<ConversationMessage, 'id'>), id });
const stored = <T extends { id: string }>(value: T): Omit<T, 'id'> => {
  const copy: Partial<T> = { ...value };
  delete copy.id;
  return copy as Omit<T, 'id'>;
};

/**
 * As conversas no Firestore. Tudo o que decide lê e grava na MESMA transação: a rajada de mensagens de uma
 * pessoa chega em gatilhos simultâneos, e é a leitura do contato dentro dela que impede duas conversas abertas.
 */
export class FirestoreConversationRepository implements IConversationRepository {
  constructor(private readonly db: Firestore, private readonly media: IConversationMediaStore) {}

  private collection(tenantId: string, name: string) {
    return this.db.collection('tenants').doc(tenantId).collection(name);
  }
  private thread(tenantId: string, id: string): DocumentReference {
    return this.collection(tenantId, CONVERSATION_THREADS_COLLECTION).doc(id);
  }
  private contact(tenantId: string, id: string): DocumentReference {
    return this.collection(tenantId, CONVERSATION_CONTACTS_COLLECTION).doc(id);
  }
  private ref(tenantId: string, id: string): DocumentReference {
    return this.collection(tenantId, CONVERSATION_REFS_COLLECTION).doc(id);
  }
  private message(tenantId: string, threadId: string, id: string): DocumentReference {
    return this.thread(tenantId, threadId).collection(CONVERSATION_MESSAGES_SUBCOLLECTION).doc(id);
  }

  private async threadIn(tx: Transaction, tenantId: string, id: string | null): Promise<ConversationThread | null> {
    if (!id) return null;
    const snap = await tx.get(this.thread(tenantId, id));
    return snap.exists ? threadOf(snap.id, snap.data() ?? {}) : null;
  }

  async enqueue(events: readonly QueuedConversationEvent[], now: number): Promise<void> {
    await Promise.all(events.map(async ({ tenantId, channelId, event }) => {
      const id = event.kind === 'message'
        ? digest('message', channelId, event.externalId)
        : digest('status', channelId, event.externalId, event.status);
      try {
        await this.collection(tenantId, CONVERSATION_EVENTS_COLLECTION).doc(id).create({
          channelId,
          event,
          receivedAt: now,
          // Por ele o apagamento a pedido da pessoa alcança também o que ainda está na fila.
          contactId: event.kind === 'message' ? contactIdOf(channelId, event.address) : null,
        });
      } catch (error) {
        if (!alreadyExists(error)) throw error;
      }
    }));
  }

  async dequeue(tenantId: string, eventId: string): Promise<void> {
    await this.collection(tenantId, CONVERSATION_EVENTS_COLLECTION).doc(eventId).delete();
  }

  async recordInbound(
    tenantId: string,
    channel: StoredConversationChannel,
    event: InboundConversationMessage,
    { now, continueWithinMs }: { now: number; continueWithinMs: number },
  ): Promise<InboundRecord | null> {
    const ref = digest(channel.id, event.externalId);
    const contactId = contactIdOf(channel.id, event.address);
    const contactRef = this.contact(tenantId, contactId);

    return this.db.runTransaction(async (tx): Promise<InboundRecord | null> => {
      const [refSnap, contactSnap] = await tx.getAll(this.ref(tenantId, ref), contactRef);
      const known = contactSnap.exists ? contactOf(contactId, contactSnap.data() ?? {}) : null;

      if (refSnap.exists) {
        const { threadId, messageId } = refSnap.data() as MessageRef;
        const thread = await this.threadIn(tx, tenantId, threadId);
        const message = await tx.get(this.message(tenantId, threadId, messageId));
        if (!thread || !known || !message.exists) return null;
        return { outcome: 'duplicate', ref, thread, contact: known, message: messageOf(message.id, message.data() ?? {}) };
      }

      const quotedRef = event.replyToExternalId
        ? (await tx.get(this.ref(tenantId, digest(channel.id, event.replyToExternalId)))).data() as MessageRef | undefined
        : undefined;
      const open = await this.threadIn(tx, tenantId, known?.openThreadId ?? null);
      // Com uma provisória aberta, a "anterior" é a que ela pode continuar.
      const last = await this.threadIn(tx, tenantId, open?.continuationOf ?? known?.lastThreadId ?? null);
      const quotedThread = await this.threadIn(tx, tenantId, quotedRef?.threadId ?? null);
      const quoted = quotedThread?.contactId === contactId ? quotedThread : null;

      const route = routeInbound({ open, last, quoted, choice: parseConversationChoice(event.choice), now, continueWithinMs });
      const merging = route.kind === 'merge'
        ? await tx.get(this.thread(tenantId, route.from).collection(CONVERSATION_MESSAGES_SUBCOLLECTION).limit(CONVERSATION_MERGE_MAX_MESSAGES + 1))
        : null;
      const mergeable = merging !== null && merging.size <= CONVERSATION_MERGE_MAX_MESSAGES;

      const name = event.contactName || known?.name || event.address.phone || '';
      const phone = event.address.phone ?? known?.address.phone ?? null;
      const target = route.kind === 'merge' ? (mergeable ? last : open)
        : route.kind === 'reopen' ? quoted
          : route.kind === 'open' ? open : null;
      const id = target?.id ?? this.collection(tenantId, CONVERSATION_THREADS_COLLECTION).doc().id;
      const reopened = target !== null && !isOpenThread(target.status);
      const unreadBefore = target === null ? 0 : target.unread + (mergeable && open ? open.unread : 0);
      const latest = target === null || event.sentAt >= target.lastMessageAt;
      const settled = route.kind === 'open' ? route.settlesContinuation : route.kind === 'merge';

      const thread: ConversationThread = {
        ...(target ?? {
          id,
          channelId: channel.id,
          contactId,
          createdAt: now,
          firstRef: ref,
          status: 'queued' as const,
          assigneeId: null,
          assigneeName: '',
          preview: '',
          lastMessageAt: 0,
          lastInboundAt: 0,
          closedAt: null,
          unreadSinceRef: null,
          unread: 0,
        }),
        channelName: channel.settings.name,
        contactName: name,
        contactPhone: phone,
        ...(reopened ? { status: 'queued' as const, assigneeId: null, assigneeName: '', closedAt: null } : {}),
        ...(latest ? { preview: conversationPreview(event.text || event.media?.name || ''), lastMessageAt: event.sentAt } : {}),
        lastInboundAt: Math.max(target?.lastInboundAt ?? 0, known?.lastInboundAt ?? 0, event.sentAt),
        unread: unreadBefore + 1,
        // A provisória que se junta à anterior leva as etiquetas dela: quem a classificou não perde o que fez.
        tagIds: [...new Set([...(target?.tagIds ?? []), ...(mergeable ? open?.tagIds ?? [] : [])])],
        unreadSinceRef: unreadBefore === 0 ? ref : target?.unreadSinceRef ?? ref,
        continuationOf: route.kind === 'new' ? route.continuationOf : settled || reopened ? null : target?.continuationOf ?? null,
      };
      const contact: ConversationContact = {
        // O vínculo e os pedidos de confirmação são do contato, e a mensagem nova não os apaga.
        ...known,
        id: contactId,
        address: { userId: event.address.userId, phone },
        name,
        openThreadId: id,
        lastThreadId: id,
        lastInboundAt: Math.max(known?.lastInboundAt ?? 0, event.sentAt),
        firstRef: known?.firstRef ?? ref,
      };
      const message: ConversationMessage = {
        id: ref,
        direction: 'in',
        author: { kind: 'contact', id: contactId, name },
        text: event.text,
        media: event.media
          ? { kind: event.media.kind, name: event.media.name, contentType: event.media.contentType, size: 0, state: 'pending', storagePath: null }
          : null,
        unsupported: event.unsupported,
        replyTo: quoted ? quotedRef?.messageId ?? null : null,
        sentAt: event.sentAt,
        status: null,
        error: null,
      };

      if (route.kind === 'merge' && mergeable) {
        merging.docs.forEach((doc) => {
          const data = doc.data();
          tx.set(this.message(tenantId, id, doc.id), data);
          tx.delete(doc.ref);
          if (typeof data.ref === 'string') tx.set(this.ref(tenantId, data.ref), { threadId: id, messageId: doc.id });
        });
        tx.delete(this.thread(tenantId, route.from));
      }
      tx.set(this.thread(tenantId, id), stored(thread));
      tx.set(contactRef, stored(contact));
      tx.set(this.message(tenantId, id, ref), { ...stored(message), ref });
      tx.create(this.ref(tenantId, ref), { threadId: id, messageId: ref });
      return { outcome: 'created', ref, thread, contact, message };
    });
  }

  async setMedia(tenantId: string, ref: string, media: ConversationMedia): Promise<void> {
    await this.updateByRef(tenantId, ref, () => ({ media }));
  }

  async applyStatus(
    tenantId: string, channelId: string, externalId: string, status: ConversationDeliveryStatus, error: string | null,
  ): Promise<'applied' | 'unknown'> {
    return this.updateByRef(tenantId, digest(channelId, externalId), (message) => {
      const next = furthestDelivery(message.status, status);
      return next === message.status ? null : { status: next, error: next === 'failed' ? error : null };
    });
  }

  /** A mensagem é achada pela marca, e não pelo caminho: a junção a muda de conversa no meio do processamento. */
  private updateByRef(
    tenantId: string, ref: string, patchOf: (message: ConversationMessage) => Partial<ConversationMessage> | null,
  ): Promise<'applied' | 'unknown'> {
    return this.db.runTransaction(async (tx) => {
      const location = (await tx.get(this.ref(tenantId, ref))).data() as MessageRef | undefined;
      if (!location) return 'unknown';
      const messageRef = this.message(tenantId, location.threadId, location.messageId);
      const snap = await tx.get(messageRef);
      const patch = snap.exists ? patchOf(messageOf(snap.id, snap.data() ?? {})) : null;
      if (patch) tx.update(messageRef, patch);
      return 'applied';
    });
  }

  async transition(tenantId: string, threadId: string, decide: DecideThread): Promise<TransitionResult> {
    return this.db.runTransaction(async (tx): Promise<TransitionResult> => {
      const thread = await this.threadIn(tx, tenantId, threadId);
      const contact = thread ? await this.contactIn(tx, tenantId, thread.contactId) : null;
      if (!thread || !contact) return { ok: false, reason: 'not-found', thread: null };
      const decision = decide(thread, contact);
      if (!decision.ok) return { ...decision, thread };
      const next = this.writeThread(tx, tenantId, thread, contact, decision.patch);
      return { ok: true, thread: next };
    });
  }

  private async contactIn(tx: Transaction, tenantId: string, id: string): Promise<ConversationContact | null> {
    const snap = await tx.get(this.contact(tenantId, id));
    return snap.exists ? contactOf(snap.id, snap.data() ?? {}) : null;
  }

  /** O apontador do contato para a conversa aberta muda junto com a situação dela, sempre. */
  private writeThread(
    tx: Transaction, tenantId: string, thread: ConversationThread, contact: ConversationContact, patch: Partial<ConversationThread>,
  ): ConversationThread {
    const next = { ...thread, ...patch, id: thread.id };
    if (Object.keys(patch).length === 0) return next;
    tx.update(this.thread(tenantId, thread.id), patch);
    if (isOpenThread(next.status) !== isOpenThread(thread.status)) {
      tx.update(this.contact(tenantId, contact.id), { openThreadId: isOpenThread(next.status) ? thread.id : null, lastThreadId: thread.id });
    }
    return next;
  }

  async appendOutgoing(
    tenantId: string,
    threadId: string,
    { id, direction, author, text, sentAt }: { id: string; direction: 'out' | 'note'; author: ConversationAuthor; text: string; sentAt: number },
    decide: DecideThread,
  ): Promise<AppendResult> {
    return this.db.runTransaction(async (tx): Promise<AppendResult> => {
      const thread = await this.threadIn(tx, tenantId, threadId);
      const contact = thread ? await this.contactIn(tx, tenantId, thread.contactId) : null;
      if (!thread || !contact) return { ok: false, reason: 'not-found' };
      const messageRef = this.message(tenantId, threadId, id);
      const existing = await tx.get(messageRef);
      if (existing.exists) {
        return { ok: true, created: false, thread, contact, message: messageOf(id, existing.data() ?? {}) };
      }
      const decision = decide(thread, contact);
      if (!decision.ok) return decision;
      const message: ConversationMessage = {
        id, direction, author, text, sentAt, media: null, unsupported: null, replyTo: null,
        status: direction === 'out' ? 'pending' : null, error: null,
      };
      tx.create(messageRef, stored(message));
      const next = this.writeThread(tx, tenantId, thread, contact, {
        ...decision.patch,
        ...(author.kind === 'member' && direction === 'out'
          ? { preview: conversationPreview(text), lastMessageAt: Math.max(thread.lastMessageAt, sentAt), unread: 0, unreadSinceRef: null }
          : {}),
      });
      return { ok: true, created: true, thread: next, contact, message };
    });
  }

  async settleOutgoing(
    tenantId: string, thread: { id: string; channelId: string }, messageId: string, result: { externalId: string } | { error: string },
  ): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const messageRef = this.message(tenantId, thread.id, messageId);
      const snap = await tx.get(messageRef);
      if (!snap.exists) return;
      if ('error' in result) {
        tx.update(messageRef, { status: 'failed', error: result.error });
        return;
      }
      const ref = digest(thread.channelId, result.externalId);
      tx.update(messageRef, { status: furthestDelivery(messageOf(snap.id, snap.data() ?? {}).status, 'sent'), ref });
      tx.set(this.ref(tenantId, ref), { threadId: thread.id, messageId });
    });
  }

  contactIdOf(channelId: string, address: ConversationAddress): string {
    return contactIdOf(channelId, address);
  }

  inboundRef(channelId: string, externalId: string): string {
    return digest(channelId, externalId);
  }

  async getContact(tenantId: string, contactId: string): Promise<ConversationContact | null> {
    const snap = await this.contact(tenantId, contactId).get();
    return snap.exists ? contactOf(snap.id, snap.data() ?? {}) : null;
  }

  async getThread(tenantId: string, threadId: string): Promise<ConversationThread | null> {
    const snap = await this.thread(tenantId, threadId).get();
    return snap.exists ? threadOf(snap.id, snap.data() ?? {}) : null;
  }

  async changeContact<T>(
    tenantId: string,
    contactId: string,
    decide: (contact: ConversationContact | null) => { patch: ContactIdentityPatch | null; result: T },
  ): Promise<T> {
    return this.db.runTransaction(async (tx) => {
      const { patch, result } = decide(await this.contactIn(tx, tenantId, contactId));
      if (patch) tx.update(this.contact(tenantId, contactId), patch);
      return result;
    });
  }

  async linkedContacts(tenantId: string, { userId, now, max }: { userId?: string; now: number; max: number }): Promise<ConversationContact[]> {
    const contacts = this.collection(tenantId, CONVERSATION_CONTACTS_COLLECTION);
    // Uma condição só por consulta: as duas juntas pediriam um índice, e os vínculos de uma pessoa são poucos.
    const snap = await (userId
      ? contacts.where('identity.userId', '==', userId).limit(max)
      : contacts.where('identity.expiresAt', '>', now).orderBy('identity.expiresAt', 'desc').limit(max)).get();
    return snap.docs.map((doc) => contactOf(doc.id, doc.data())).filter((contact) => (contact.identity?.expiresAt ?? 0) > now);
  }

  async codesSentTo(tenantId: string, userId: string, since: number): Promise<number> {
    const snap = await this.collection(tenantId, CONVERSATION_CONTACTS_COLLECTION).where('codeRequest.userId', '==', userId).get();
    return snap.docs.reduce((total, doc) => (
      total + (contactOf(doc.id, doc.data()).codeRequestedAt ?? []).filter((at) => at > since).length
    ), 0);
  }

  /** Arquivos e marcas ANTES da conversa: apagada ela, ninguém mais saberia quais eram. */
  private async eraseThread(tenantId: string, threadId: string): Promise<void> {
    const messages = await this.thread(tenantId, threadId).collection(CONVERSATION_MESSAGES_SUBCOLLECTION).select('ref', 'media').get();
    const paths = messages.docs.map((doc) => (doc.get('media') as ConversationMedia | null)?.storagePath).filter((path): path is string => !!path);
    await this.media.remove(paths);
    const refs = messages.docs.map((doc) => doc.get('ref') as unknown).filter((ref): ref is string => typeof ref === 'string');
    for (let start = 0; start < refs.length; start += BATCH_LIMIT) {
      const batch = this.db.batch();
      refs.slice(start, start + BATCH_LIMIT).forEach((ref) => batch.delete(this.ref(tenantId, ref)));
      await batch.commit();
    }
    await this.db.recursiveDelete(this.thread(tenantId, threadId));
  }

  async eraseContact(tenantId: string, contactId: string): Promise<{ threads: number }> {
    const threads = await this.collection(tenantId, CONVERSATION_THREADS_COLLECTION).where('contactId', '==', contactId).select().get();
    for (const thread of threads.docs) await this.eraseThread(tenantId, thread.id);
    const queued = await this.collection(tenantId, CONVERSATION_EVENTS_COLLECTION).where('contactId', '==', contactId).select().get();
    await Promise.all(queued.docs.map((doc) => doc.ref.delete()));
    await this.contact(tenantId, contactId).delete();
    return { threads: threads.size };
  }

  async purgeThreadsBefore(tenantId: string, before: number, limit: number): Promise<number> {
    const expired = await this.collection(tenantId, CONVERSATION_THREADS_COLLECTION)
      .where('lastMessageAt', '<', before).orderBy('lastMessageAt').limit(limit).get();
    for (const doc of expired.docs) {
      const { contactId } = threadOf(doc.id, doc.data());
      await this.eraseThread(tenantId, doc.id);
      const [remaining] = (await this.collection(tenantId, CONVERSATION_THREADS_COLLECTION).where('contactId', '==', contactId).limit(1).get()).docs;
      if (!remaining) await this.contact(tenantId, contactId).delete();
    }
    return expired.size;
  }

  async purgeEventsBefore(tenantId: string, before: number, limit: number): Promise<number> {
    const expired = await this.collection(tenantId, CONVERSATION_EVENTS_COLLECTION).where('receivedAt', '<', before).limit(limit).get();
    if (expired.empty) return 0;
    const batch = this.db.batch();
    expired.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    return expired.size;
  }
}

