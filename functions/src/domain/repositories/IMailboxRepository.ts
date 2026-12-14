import type {
  ForwardingConfirmation,
  MailEventPayload,
  MailInboundOutcome,
  MailboxHealth,
  MailboxReadingStart,
  MailboxSettings,
} from '../schema/mailbox';

/**
 * Onde a leitura parou. `uidValidity` é o que o IMAP promete manter enquanto os UIDs valem: mudou, os
 * números de antes não dizem mais nada, e a leitura recomeça pela data (ver `pollMailbox`).
 */
export interface MailboxCursor {
  uidValidity: string;
  lastUid: number;
}

export interface MailboxRef {
  tenantId: string;
  id: string;
}

export interface StoredMailbox extends MailboxRef {
  /** `null`: a caixa é do escritório. */
  ownerId: string | null;
  settings: MailboxSettings;
  hasPassword: boolean;
  cursor: MailboxCursor | null;
  /** Onde a leitura começou; nasce e é zerado junto com o ponto. */
  readingSince: MailboxReadingStart | null;
  nextPollAt: Date | null;
  health: MailboxHealth;
  /** O código do endereço de encaminhamento — só na caixa `forward`. */
  inboundToken: string | null;
  forwardingConfirmation: ForwardingConfirmation | null;
  /** As contagens do encaminhamento: dia → desfecho → quantos. Só números. */
  inboundStats: Record<string, Partial<Record<MailInboundOutcome, number>>>;
}

/** Uma marca de `mail_messages` — o que a aba "Recebidos" mostra. */
export interface DeliveredMessage {
  key: string;
  from: string;
  subject: string;
  date: string | null;
  receivedAt: Date;
  workflowIds: string[];
}

/** O que uma leitura deixa gravado: onde parou, quando ler de novo, e como foi. */
export interface MailboxPollOutcome {
  cursor: MailboxCursor | null;
  /** `null`: a caixa sai da fila de leitura (deixou de ser lida — virou de encaminhamento). */
  nextPollAt: Date | null;
  health: MailboxHealth;
  /** Ausente: mantém o gravado. Só muda quando o ponto nasce (o começo) ou é zerado (`null`). */
  readingSince?: MailboxReadingStart | null;
}

/** Uma mensagem entregue: o registro dela e um evento por automação que a quis. */
export interface MailDelivery {
  /** O id de `mail_messages`: o hash de caixa + `Message-ID`. É ele que torna a entrega única. */
  key: string;
  record: Record<string, unknown>;
  events: Array<{ id: string; target: string; payload: MailEventPayload }>;
}

export interface IMailboxRepository {
  listForTenant(tenantId: string): Promise<StoredMailbox[]>;
  get(tenantId: string, id: string): Promise<StoredMailbox | null>;
  /**
   * Cria (sem `id`) ou altera a configuração. `password` ausente MANTÉM a gravada. Mudar a conta, a pasta ou
   * as assinaturas zera o ponto de leitura: os UIDs de outra pasta não são os desta, e a automação recém-ligada
   * não recebe o que chegou antes de ela existir.
   */
  save(input: {
    tenantId: string;
    id: string | null;
    ownerId: string | null;
    settings: MailboxSettings;
    password: string | null;
    actorId: string;
    now: Date;
  }): Promise<string>;
  remove(tenantId: string, id: string): Promise<void>;
  /** A marca de uma mensagem entregue: de que caixa veio e onde ela ficou guardada. `null` se expirou. */
  getMessage(tenantId: string, key: string): Promise<{ mailboxId: string; rawStoragePath: string | null } | null>;
  /**
   * As automações a que cada mensagem foi entregue, pelas marcas — uma leitura em lote. A que não tem marca
   * (nunca entregue, ou já expirada) fica fora do mapa.
   */
  deliveredTo(tenantId: string, keys: string[]): Promise<Map<string, string[]>>;
  /** A caixa de encaminhamento dona do código, em qualquer escritório. */
  findByInboundToken(token: string): Promise<MailboxRef | null>;
  /** O que o encaminhamento deixa na caixa: como foi a última entrega, ou a confirmação do Gmail. */
  recordInbound(ref: MailboxRef, update: {
    health?: MailboxHealth;
    forwardingConfirmation?: ForwardingConfirmation | null;
    /** Conta UM e-mail no dia, por incremento — dois e-mails ao mesmo tempo não se apagam — e descarta os dias vencidos. */
    count?: { day: string; outcome: MailInboundOutcome; dropDays: string[] };
  }): Promise<void>;
  /** As mensagens que a caixa entregou, a mais recente primeiro, em páginas pela chave da última. */
  listDelivered(tenantId: string, mailboxId: string, limit: number, afterKey: string | null): Promise<DeliveredMessage[]>;
  password(tenantId: string, id: string): Promise<string | null>;
  /** As caixas vencidas de TODOS os escritórios — uma consulta de grupo de coleção. */
  listDue(now: Date, limit: number): Promise<MailboxRef[]>;
  /**
   * Toma a caixa para ler, numa transação: só se ainda estiver vencida e ninguém a estiver lendo. Duas
   * execuções simultâneas da função: uma lê, a outra recebe `null`.
   */
  claim(ref: MailboxRef, now: Date, leaseUntil: Date): Promise<StoredMailbox | null>;
  release(ref: MailboxRef, outcome: MailboxPollOutcome): Promise<void>;
  /**
   * Grava a mensagem e os eventos numa transação. `duplicate`: a mensagem já tinha sido entregue (outra
   * leitura, ou o reinício pela data depois de o servidor trocar os UIDs) — nenhum evento é publicado.
   */
  deliver(tenantId: string, delivery: MailDelivery): Promise<'delivered' | 'duplicate'>;
}
