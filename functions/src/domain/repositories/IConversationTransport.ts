import type { ConversationChannelLink, ConversationDeliveryStatus, ConversationMediaKind } from '../schema/conversation/conversation';

/** Quem escreveu, como o transporte o identifica. O telefone pode não vir: quem usa nome de usuário o esconde. */
export interface ConversationAddress {
  userId: string | null;
  phone: string | null;
}

export interface InboundConversationMessage {
  kind: 'message';
  /** A linha do escritório que recebeu, no nome do transporte. */
  lineId: string;
  externalId: string;
  address: ConversationAddress;
  contactName: string;
  sentAt: number;
  text: string;
  media: { kind: ConversationMediaKind; externalId: string; name: string; contentType: string } | null;
  replyToExternalId: string | null;
  /** O id do botão tocado, quando a mensagem é uma resposta a botões nossos. */
  choice: string | null;
  unsupported: string | null;
}

export interface ConversationStatusUpdate {
  kind: 'status';
  lineId: string;
  externalId: string;
  status: ConversationDeliveryStatus;
  sentAt: number;
  error: string | null;
}

export type ConversationEvent = InboundConversationMessage | ConversationStatusUpdate;

export interface ConversationCredential {
  lineId: string;
  accessToken: string;
}

export interface OutboundConversationContent {
  text: string;
  buttons?: readonly { id: string; label: string }[];
  replyToExternalId?: string | null;
}

export type DownloadedConversationMedia =
  | { state: 'stored'; data: Buffer; contentType: string }
  /** Definitivo: tentar de novo dá na mesma. */
  | { state: 'too-large' | 'unavailable' };

/** A recusa do provedor, com a frase dele — é o que a tela mostra ao lado da mensagem que não saiu. */
export class ConversationTransportError extends Error {
  /** `isCredentialRefused`: o token não vale mais, e nada passa até alguém gravar outro. */
  constructor(message: string, readonly isCredentialRefused = false) {
    super(message);
    this.name = 'ConversationTransportError';
  }
}

export interface VerifiedConversationLine {
  displayPhone: string | null;
  accessTokenExpiresAt: number | null;
  link: ConversationChannelLink;
}

export interface IConversationTransport {
  /** O corpo do webhook, já com a assinatura conferida, em fatos que o resto do kernel entende. */
  parse(body: unknown): ConversationEvent[];
  send(credential: ConversationCredential, to: ConversationAddress, content: OutboundConversationContent): Promise<{ externalId: string }>;
  /** Lança só quando vale tentar de novo. */
  download(credential: ConversationCredential, mediaId: string, maxBytes: number): Promise<DownloadedConversationMedia>;
  /**
   * As formas em que o MESMO número pode estar num cadastro. Há país em que o provedor entrega o número sem um
   * dígito que as pessoas escrevem, e só o transporte sabe disso.
   */
  phoneForms(phone: string): string[];
  /** Confere a credencial SEM mandar mensagem a ninguém, e liga a conta ao aplicativo quando falta. */
  verify(credential: ConversationCredential, accountId: string): Promise<VerifiedConversationLine>;
}
