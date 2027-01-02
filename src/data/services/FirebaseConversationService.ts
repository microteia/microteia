import { httpsCallable } from 'firebase/functions';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { db, functions, storage } from '../../infrastructure/firebase/config';
import type { ConversationListQuery, ConversationMove, IConversationService, SaveConversationChannelInput } from '../../domain/repositories/IConversationService';
import type {
  ConversationAgent,
  ConversationChannelTestResult,
  ConversationChannelView,
  ConversationIdentityLinkView,
  ConversationIdentityMethod,
  ConversationIdentityView,
  ConversationLinkPreview,
  ConversationRecord,
  ConversationMessage,
  ConversationRequest,
  ConversationThread,
} from '../../domain/schema/conversation/conversation';
import { CONVERSATION_MESSAGES_SUBCOLLECTION, CONVERSATION_THREADS_COLLECTION } from '../../domain/schema/conversation/conversation';
import { CONVERSATION_MANAGE_FUNCTION } from '../../domain/schema/conversation/conversationBackend';

const manage = httpsCallable<ConversationRequest, unknown>(functions, CONVERSATION_MANAGE_FUNCTION);
const call = async <T>(request: ConversationRequest): Promise<T> => (await manage(request)).data as T;

const threads = (tenantId: string) => collection(db, 'tenants', tenantId, CONVERSATION_THREADS_COLLECTION);

export class FirebaseConversationService implements IConversationService {
  watchThreads(
    tenantId: string, { statuses, assigneeId, tagIds, max }: ConversationListQuery,
    onChange: (value: ConversationThread[]) => void, onError: (error: Error) => void,
  ): () => void {
    return onSnapshot(
      query(
        threads(tenantId),
        ...(assigneeId ? [where('assigneeId', '==', assigneeId)] : []),
        ...(tagIds.length > 0 ? [where('tagIds', 'array-contains-any', [...tagIds])] : []),
        where('status', 'in', [...statuses]),
        orderBy('lastMessageAt', 'desc'),
        limit(max),
      ),
      (snap) => onChange(snap.docs.map((one) => ({ ...(one.data() as Omit<ConversationThread, 'id'>), id: one.id }))),
      onError,
    );
  }

  watchThread(
    tenantId: string, threadId: string, onChange: (value: ConversationThread | null) => void, onError: (error: Error) => void,
  ): () => void {
    return onSnapshot(
      doc(threads(tenantId), threadId),
      (snap) => onChange(snap.exists() ? { ...(snap.data() as Omit<ConversationThread, 'id'>), id: snap.id } : null),
      onError,
    );
  }

  watchMessages(
    tenantId: string, threadId: string, max: number, onChange: (value: ConversationMessage[]) => void, onError: (error: Error) => void,
  ): () => void {
    return onSnapshot(
      query(collection(threads(tenantId), threadId, CONVERSATION_MESSAGES_SUBCOLLECTION), orderBy('sentAt', 'desc'), limit(max)),
      (snap) => onChange(snap.docs.map((one) => ({ ...(one.data() as Omit<ConversationMessage, 'id'>), id: one.id }))),
      onError,
    );
  }

  mediaUrl(storagePath: string): Promise<string> {
    return getDownloadURL(ref(storage, storagePath));
  }

  async move(tenantId: string, threadId: string, move: ConversationMove): Promise<void> {
    await call({ tenantId, op: move, threadId });
  }

  async transfer(tenantId: string, threadId: string, memberId: string): Promise<void> {
    await call({ tenantId, op: 'transfer', threadId, memberId });
  }

  async setTags(tenantId: string, threadId: string, tagIds: readonly string[]): Promise<void> {
    await call({ tenantId, op: 'setTags', threadId, tagIds: [...tagIds] });
  }

  async agents(tenantId: string): Promise<ConversationAgent[]> {
    return (await call<{ agents: ConversationAgent[] }>({ tenantId, op: 'agents' })).agents;
  }

  async reply(tenantId: string, threadId: string, requestId: string, text: string): Promise<boolean> {
    return (await call<{ sent: boolean }>({ tenantId, op: 'reply', threadId, requestId, text })).sent;
  }

  async note(tenantId: string, threadId: string, requestId: string, text: string): Promise<void> {
    await call({ tenantId, op: 'note', threadId, requestId, text });
  }

  async eraseContact(tenantId: string, threadId: string): Promise<void> {
    await call({ tenantId, op: 'erase', threadId });
  }

  identity(tenantId: string, threadId: string): Promise<ConversationIdentityView> {
    return call({ tenantId, op: 'identity', threadId });
  }

  async askIdentity(tenantId: string, threadId: string, requestId: string, method: ConversationIdentityMethod): Promise<boolean> {
    return (await call<{ sent: boolean }>(method === 'code'
      ? { tenantId, op: 'requestCode', threadId, requestId }
      : { tenantId, op: 'requestLink', threadId, requestId, origin: window.location.origin })).sent;
  }

  async identityRecords(tenantId: string, threadId: string): Promise<ConversationRecord[] | null> {
    return (await call<{ records: ConversationRecord[] | null }>({ tenantId, op: 'identityRecords', threadId })).records;
  }

  async inviteAndAsk(
    tenantId: string, threadId: string, requestId: string, { collection, recordId }: Pick<ConversationRecord, 'collection' | 'recordId'>,
  ): Promise<boolean> {
    return (await call<{ sent: boolean }>({
      tenantId, op: 'inviteAndRequestLink', threadId, requestId, origin: window.location.origin, collection, recordId,
    })).sent;
  }

  async identityLinks(tenantId: string): Promise<ConversationIdentityLinkView[]> {
    return (await call<{ links: ConversationIdentityLinkView[] }>({ tenantId, op: 'identityLinks' })).links;
  }

  async removeIdentityLink(tenantId: string, contactId: string): Promise<void> {
    await call({ tenantId, op: 'removeIdentityLink', contactId });
  }

  previewLink(tenantId: string, token: string): Promise<ConversationLinkPreview> {
    return call({ tenantId, op: 'previewLink', token });
  }

  async confirmLink(tenantId: string, token: string): Promise<void> {
    await call({ tenantId, op: 'confirmLink', token });
  }

  async myIdentityLinks(tenantId: string): Promise<ConversationIdentityLinkView[]> {
    return (await call<{ links: ConversationIdentityLinkView[] }>({ tenantId, op: 'myIdentityLinks' })).links;
  }

  async removeMyIdentityLink(tenantId: string, contactId: string): Promise<void> {
    await call({ tenantId, op: 'removeMyIdentityLink', contactId });
  }

  async channels(tenantId: string): Promise<ConversationChannelView[]> {
    return (await call<{ channels: ConversationChannelView[] }>({ tenantId, op: 'channels' })).channels;
  }

  async saveChannel(tenantId: string, { id, settings, accessToken, appSecret }: SaveConversationChannelInput): Promise<string> {
    return (await call<{ id: string }>({
      tenantId,
      op: 'saveChannel',
      ...(id ? { id } : {}),
      settings,
      ...(accessToken ? { accessToken } : {}),
      ...(appSecret ? { appSecret } : {}),
    })).id;
  }

  testChannel(tenantId: string, id: string): Promise<ConversationChannelTestResult> {
    return call({ tenantId, op: 'testChannel', id });
  }

  async removeChannel(tenantId: string, id: string): Promise<void> {
    await call({ tenantId, op: 'removeChannel', id });
  }
}
