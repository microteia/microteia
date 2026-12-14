import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { WorkflowDefinition } from '../entities/Workflow';
import type { ParsedMail } from '../repositories/IMailReader';
import type { MailDelivery, MailboxRef, StoredMailbox } from '../repositories/IMailboxRepository';
import {
  MAIL_INBOUND_TIMESTAMP_TOLERANCE_SECONDS,
  expiredInboundStatsDays,
  forwardingConfirmationOf,
  inboundStatsDay,
  mailInboundOutcomeOf,
  mailInboundTokenOf,
} from '../schema/mailbox';
import type { ForwardingConfirmation, MailInboundAddressing, MailInboundOutcome, MailboxHealth } from '../schema/mailbox';
import { deliverParsedMail, subscribedWorkflows, withResolvedFilters } from './mailboxPolling';

export type InboundSignatureIssue = 'missing' | 'stale' | 'invalid';

/**
 * A chamada veio do provedor de recepção da instalação? A conta é HMAC-SHA256 de
 * `<timestamp>.<destinatário>.<corpo cru>` com o segredo da instalação: o destinatário entra na conta porque
 * é ele que escolhe a caixa — sem isso, uma mensagem capturada poderia ser reenviada para OUTRA caixa. A data
 * fora da folga recusa a cópia velha.
 */
export const inboundSignatureIssue = (
  secret: string,
  headers: { timestamp: string; recipient: string; signature: string },
  rawBody: Buffer,
  nowSeconds: number,
): InboundSignatureIssue | null => {
  if (!headers.timestamp || !headers.recipient || !headers.signature) return 'missing';
  const timestamp = Number(headers.timestamp);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > MAIL_INBOUND_TIMESTAMP_TOLERANCE_SECONDS) return 'stale';

  const expected = createHmac('sha256', secret)
    .update(`${headers.timestamp}.${headers.recipient}.`)
    .update(rawBody)
    .digest();
  const received = Buffer.from(headers.signature.trim().replace(/^sha256=/i, ''), 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected) ? null : 'invalid';
};

export type InboundOutcome = 'unknown-recipient' | 'confirmation' | 'disabled' | 'delivered' | 'duplicate' | 'ignored';

export interface ReceiveInboundDeps {
  findByInboundToken: (token: string) => Promise<MailboxRef | null>;
  getMailbox: (ref: MailboxRef) => Promise<StoredMailbox | null>;
  mailWorkflows: (tenantId: string) => Promise<WorkflowDefinition[]>;
  deliver: (tenantId: string, delivery: MailDelivery) => Promise<'delivered' | 'duplicate'>;
  recordInbound: (
    ref: MailboxRef,
    update: {
      health?: MailboxHealth;
      forwardingConfirmation?: ForwardingConfirmation | null;
      count?: { day: string; outcome: MailInboundOutcome; dropDays: string[] };
    },
  ) => Promise<void>;
  parse: (raw: Buffer) => Promise<ParsedMail>;
  now: () => Date;
  storeRaw?: (tenantId: string, key: string, raw: Buffer) => Promise<string>;
  officeValues?: (tenantId: string) => Promise<Record<string, unknown>>;
  /** O escritório está suspenso (#121): a mensagem é recusada como a de uma caixa desligada. */
  organizationSuspended?: (tenantId: string) => Promise<boolean>;
}

/**
 * Recebe UMA mensagem encaminhada, já com a assinatura conferida.
 *
 * O destinatário que não é de caixa nenhuma (ou de caixa que não é de encaminhamento) é descartado sem
 * erro: responder diferente ensinaria quais endereços existem, e um erro faria o provedor repetir para
 * sempre. A confirmação do Gmail não vai para automação nenhuma — vai para a tela da caixa.
 */
export const receiveInboundMail = async (
  input: { addressing: MailInboundAddressing; recipient: string; raw: Buffer },
  deps: ReceiveInboundDeps,
): Promise<InboundOutcome> => {
  const token = mailInboundTokenOf(input.recipient, input.addressing);
  const ref = token ? await deps.findByInboundToken(token) : null;
  const mailbox = ref ? await deps.getMailbox(ref) : null;
  if (!ref || !mailbox || mailbox.settings.source !== 'forward') return 'unknown-recipient';

  const mail = await deps.parse(input.raw);
  const now = deps.now();
  const confirmation = forwardingConfirmationOf(mail, now);
  if (confirmation) {
    await deps.recordInbound(ref, { forwardingConfirmation: confirmation });
    return 'confirmation';
  }
  if (!mailbox.settings.enabled || await deps.organizationSuspended?.(mailbox.tenantId)) return 'disabled';

  const targets = await withResolvedFilters(
    mailbox.tenantId,
    subscribedWorkflows(mailbox, await deps.mailWorkflows(mailbox.tenantId)),
    deps.officeValues,
  );
  const result = await deliverParsedMail(mailbox, targets, mail, input.raw, deps, {
    fallbackId: `raw:${createHash('sha256').update(input.raw).digest('hex')}`,
    source: { kind: 'forward', recipient: input.recipient },
  });

  // Só o DESFECHO é contado, nunca a mensagem (#145): quem encaminhou a caixa inteira por engano vê que quase
  // tudo é ignorado, sem que nada do que ignoramos fique guardado.
  const outcome = mailInboundOutcomeOf(result, targets.map((workflow) => workflow.mailFilter), {
    from: mail.from,
    subject: mail.subject,
    attachmentCount: mail.attachments.length,
  });
  const day = inboundStatsDay(now);
  const dropDays = expiredInboundStatsDays(Object.keys(mailbox.inboundStats), now);

  // Chegou e-mail de verdade: o encaminhamento está ligado, e a confirmação pendente não diz mais nada.
  await deps.recordInbound(ref, {
    count: { day, outcome, dropDays },
    health: {
      lastPolledAt: now.toISOString(),
      lastDeliveredAt: result === 'delivered' ? now.toISOString() : mailbox.health.lastDeliveredAt,
      lastDelivered: result === 'delivered' ? 1 : 0,
      failure: null,
    },
    forwardingConfirmation: null,
  });
  return result;
};
