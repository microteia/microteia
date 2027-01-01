import type {
  ConversationAuthor,
  ConversationChannelSettings,
  ConversationDeliveryStatus,
  ConversationIdentityMethod,
  ConversationMedia,
  ConversationMessage,
  ConversationThread,
} from '../schema/conversation/conversation';
import type { ConversationAddress, ConversationEvent, InboundConversationMessage } from './IConversationTransport';

export interface StoredConversationChannel {
  tenantId: string;
  id: string;
  settings: ConversationChannelSettings;
  displayPhone: string | null;
  verifyToken: string;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  lastReceivedAt: number | null;
  accessTokenExpiresAt: number | null;
  credentialRefusedAt: number | null;
}

export interface ConversationChannelSecrets {
  accessToken: string;
  appSecret: string;
}

export interface IConversationChannelRepository {
  list(tenantId: string): Promise<StoredConversationChannel[]>;
  get(tenantId: string, id: string): Promise<StoredConversationChannel | null>;
  secrets(tenantId: string, id: string): Promise<ConversationChannelSecrets | null>;
  /** Segredo `null` mantém o gravado. */
  save(input: {
    tenantId: string;
    id: string | null;
    settings: ConversationChannelSettings;
    accessToken: string | null;
    appSecret: string | null;
    actorId: string;
    now: number;
  }): Promise<string>;
  /** O provedor aceitou a credencial: o que ele disse dela, e a recusa anterior deixa de valer. */
  markVerified(tenantId: string, id: string, line: { displayPhone: string | null; accessTokenExpiresAt: number | null }): Promise<void>;
  /** Só marca se o token recusado ainda é o gravado: a resposta atrasada não acusa o que acabou de entrar. */
  markCredentialRefused(tenantId: string, id: string, accessToken: string, now: number): Promise<void>;
  touchReceived(tenantId: string, id: string, now: number): Promise<void>;
  /** Apaga a credencial e tira o canal da lista. O documento fica: é por ele que a varredura acha o escritório. */
  remove(tenantId: string, id: string): Promise<void>;
  /** Os escritórios que têm, ou já tiveram, canal. */
  tenantIds(): Promise<string[]>;
}

export interface QueuedConversationEvent {
  tenantId: string;
  channelId: string;
  event: ConversationEvent;
}

export interface ConversationContact {
  id: string;
  address: ConversationAddress;
  name: string;
  openThreadId: string | null;
  lastThreadId: string | null;
  lastInboundAt: number;
  firstRef: string;
  identity?: ConversationIdentityLink | null;
  linkRequest?: ConversationLinkRequest | null;
  codeRequest?: ConversationCodeRequest | null;
  /** Quando um código foi pedido para este contato, para o limite. */
  codeRequestedAt?: number[];
}

/** O contato FOI confirmado como este convidado. Não é o acesso: o convite é conferido a cada leitura. */
export interface ConversationIdentityLink {
  userId: string;
  guestName: string;
  guestEmail: string;
  method: ConversationIdentityMethod;
  linkedAt: number;
  expiresAt: number;
  /** Os nomes de quando foi confirmado: a lista os mostra sem ler o canal. */
  channelName: string;
}

export interface ConversationLinkRequest {
  hash: string;
  expiresAt: number;
}

/**
 * O código pedido. `userId` nulo é a ISCA: quem não tem cadastro passa pelas mesmas respostas, pelas mesmas
 * tentativas e pelo mesmo limite, ou a diferença diria quem é cliente.
 */
export interface ConversationCodeRequest {
  hash: string;
  salt: string;
  userId: string | null;
  sentAt: number;
  expiresAt: number;
  attemptsLeft: number;
  used: boolean;
  /** A resposta já dada a cada mensagem: o gatilho reentregue não gasta outra tentativa. */
  answers: Record<string, ConversationCodeOutcome>;
}

export type ConversationCodeOutcome = 'confirmed' | 'wrong' | 'expired';

export type ContactIdentityPatch = Partial<Pick<ConversationContact, 'identity' | 'linkRequest' | 'codeRequest' | 'codeRequestedAt'>>;

export interface InboundRecord {
  outcome: 'created' | 'duplicate';
  /** O id da marca da mensagem: por ela se acha a mensagem mesmo depois de mudar de conversa. */
  ref: string;
  thread: ConversationThread;
  contact: ConversationContact;
  message: ConversationMessage;
}

export type ThreadRefusal = 'not-found' | 'closed' | 'not-closed' | 'taken' | 'not-assignee' | 'other-open' | 'window-closed';

export type ThreadDecision =
  | { ok: true; patch: Partial<ConversationThread> }
  | { ok: false; reason: ThreadRefusal };

/** O que decide uma transição, lido na mesma transação que a grava. */
export type DecideThread = (thread: ConversationThread, contact: ConversationContact) => ThreadDecision;

export type TransitionResult = { ok: true; thread: ConversationThread } | { ok: false; reason: ThreadRefusal; thread: ConversationThread | null };

export type AppendResult =
  | { ok: true; created: boolean; thread: ConversationThread; contact: ConversationContact; message: ConversationMessage }
  | { ok: false; reason: ThreadRefusal };

export interface IConversationRepository {
  /** Guarda o que o webhook recebeu. A entrega repetida não cria outro documento. */
  enqueue(events: readonly QueuedConversationEvent[], now: number): Promise<void>;
  dequeue(tenantId: string, eventId: string): Promise<void>;

  /** `null`: a mensagem já tinha chegado, e a conversa dela não existe mais. */
  recordInbound(
    tenantId: string,
    channel: StoredConversationChannel,
    event: InboundConversationMessage,
    options: { now: number; continueWithinMs: number },
  ): Promise<InboundRecord | null>;
  setMedia(tenantId: string, ref: string, media: ConversationMedia): Promise<void>;
  /** `unknown`: a mensagem ainda não tem marca — o aviso pode ter chegado antes de a gravação terminar. */
  applyStatus(tenantId: string, channelId: string, externalId: string, status: ConversationDeliveryStatus, error: string | null): Promise<'applied' | 'unknown'>;

  transition(tenantId: string, threadId: string, decide: DecideThread): Promise<TransitionResult>;
  /** Grava a mensagem ANTES do envio. O mesmo `messageId` devolve a que já existe, com `created: false`. */
  appendOutgoing(
    tenantId: string,
    threadId: string,
    message: { id: string; direction: 'out' | 'note'; author: ConversationAuthor; text: string; sentAt: number },
    decide: DecideThread,
  ): Promise<AppendResult>;
  settleOutgoing(
    tenantId: string,
    thread: { id: string; channelId: string },
    messageId: string,
    result: { externalId: string } | { error: string },
  ): Promise<void>;

  /** O contato de quem escreveu, antes de a mensagem ser gravada. */
  contactIdOf(channelId: string, address: ConversationAddress): string;
  /** A referência da mensagem recebida: a mesma na reentrega. */
  inboundRef(channelId: string, externalId: string): string;
  getContact(tenantId: string, contactId: string): Promise<ConversationContact | null>;
  getThread(tenantId: string, threadId: string): Promise<ConversationThread | null>;
  /** Lê, decide e grava numa transação. `patch` nulo não grava nada. */
  changeContact<T>(
    tenantId: string,
    contactId: string,
    decide: (contact: ConversationContact | null) => { patch: ContactIdentityPatch | null; result: T },
  ): Promise<T>;
  /** Os contatos vinculados, do vínculo que vence por último ao primeiro. Com `userId`, só os daquele convidado. */
  linkedContacts(tenantId: string, filter: { userId?: string; now: number; max: number }): Promise<ConversationContact[]>;
  /** Quantos códigos foram mandados a este convidado desde `since`, por qualquer contato. */
  codesSentTo(tenantId: string, userId: string, since: number): Promise<number>;

  /** Tudo o que existe daquele contato: conversas, mensagens, marcas, arquivos e o que ainda está na fila. */
  eraseContact(tenantId: string, contactId: string): Promise<{ threads: number }>;
  purgeThreadsBefore(tenantId: string, before: number, limit: number): Promise<number>;
  purgeEventsBefore(tenantId: string, before: number, limit: number): Promise<number>;
}

export interface IConversationMediaStore {
  save(tenantId: string, threadId: string, messageId: string, file: { data: Buffer; contentType: string; name: string }): Promise<{ storagePath: string; contentType: string }>;
  remove(storagePaths: readonly string[]): Promise<void>;
}
