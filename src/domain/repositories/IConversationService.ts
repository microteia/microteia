import type {
  ConversationAgent,
  ConversationChannelSettings,
  ConversationChannelTestResult,
  ConversationChannelView,
  ConversationIdentityLinkView,
  ConversationIdentityMethod,
  ConversationIdentityView,
  ConversationLinkPreview,
  ConversationRecord,
  ConversationMessage,
  ConversationThread,
  ConversationThreadStatus,
} from '../schema/conversation/conversation';

export interface ConversationListQuery {
  statuses: readonly ConversationThreadStatus[];
  /** Só as desta pessoa. */
  assigneeId: string | null;
  /** Com qualquer uma destas etiquetas. Vazio não filtra. */
  tagIds: readonly string[];
  max: number;
}

export interface SaveConversationChannelInput {
  /** `null`: cria. */
  id: string | null;
  settings: ConversationChannelSettings;
  /** Vazio MANTÉM o gravado. */
  accessToken: string;
  appSecret: string;
}

export type ConversationMove = 'claim' | 'release' | 'close' | 'reopen' | 'markRead';

type Watch<T> = (value: T) => void;
type WatchError = (error: Error) => void;

/** Lê as conversas direto do Firestore, sob as regras, e muda qualquer coisa pela callable. */
export interface IConversationService {
  watchThreads(tenantId: string, query: ConversationListQuery, onChange: Watch<ConversationThread[]>, onError: WatchError): () => void;
  /** `null`: a conversa foi unida à anterior, ou apagada. */
  watchThread(tenantId: string, threadId: string, onChange: Watch<ConversationThread | null>, onError: WatchError): () => void;
  /** As mais recentes primeiro. */
  watchMessages(tenantId: string, threadId: string, max: number, onChange: Watch<ConversationMessage[]>, onError: WatchError): () => void;
  mediaUrl(storagePath: string): Promise<string>;

  move(tenantId: string, threadId: string, move: ConversationMove): Promise<void>;
  transfer(tenantId: string, threadId: string, memberId: string): Promise<void>;
  setTags(tenantId: string, threadId: string, tagIds: readonly string[]): Promise<void>;
  agents(tenantId: string): Promise<ConversationAgent[]>;
  /** `false`: o provedor recusou, e o motivo está na mensagem. */
  reply(tenantId: string, threadId: string, requestId: string, text: string): Promise<boolean>;
  note(tenantId: string, threadId: string, requestId: string, text: string): Promise<void>;
  eraseContact(tenantId: string, threadId: string): Promise<void>;

  identity(tenantId: string, threadId: string): Promise<ConversationIdentityView>;
  /** `false`: o provedor recusou, e o motivo está na mensagem. */
  askIdentity(tenantId: string, threadId: string, requestId: string, method: ConversationIdentityMethod): Promise<boolean>;
  /** `null`: quem atende não convida, ou o escritório não convida por aqui. */
  identityRecords(tenantId: string, threadId: string): Promise<ConversationRecord[] | null>;
  inviteAndAsk(tenantId: string, threadId: string, requestId: string, record: Pick<ConversationRecord, 'collection' | 'recordId'>): Promise<boolean>;
  identityLinks(tenantId: string): Promise<ConversationIdentityLinkView[]>;
  removeIdentityLink(tenantId: string, contactId: string): Promise<void>;
  /** Do convidado, sobre ele mesmo. */
  previewLink(tenantId: string, token: string): Promise<ConversationLinkPreview>;
  confirmLink(tenantId: string, token: string): Promise<void>;
  myIdentityLinks(tenantId: string): Promise<ConversationIdentityLinkView[]>;
  removeMyIdentityLink(tenantId: string, contactId: string): Promise<void>;

  channels(tenantId: string): Promise<ConversationChannelView[]>;
  saveChannel(tenantId: string, input: SaveConversationChannelInput): Promise<string>;
  testChannel(tenantId: string, id: string): Promise<ConversationChannelTestResult>;
  removeChannel(tenantId: string, id: string): Promise<void>;
}
