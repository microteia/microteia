import type { WorkflowDefinition, WorkflowExecutionStatus } from '../entities/Workflow';
import type { IMailReader, MailEnvelope, MailReadSession } from '../repositories/IMailReader';
import { MailReadError } from '../repositories/IMailReader';
import type { DeliveredMessage, StoredMailbox } from '../repositories/IMailboxRepository';
import {
  MAILBOX_RECEIVED_PAGE_SIZE,
  MAILBOX_DIAGNOSIS_DEFAULT_DAYS,
  MAILBOX_DIAGNOSIS_MAX_DAYS,
  MAILBOX_DIAGNOSIS_MAX_MESSAGES,
  MAILBOX_DIAGNOSIS_TERM_MAX_LENGTH,
  MAIL_RECEIVED_EVENT,
  isPolledMailbox,
  mailFilterRefusals,
  mailFilterUsesSettings,
  mailServerPrefilter,
  matchesMailFilter,
  resolveMailFilterWithOrigin,
} from '../schema/mailbox';
import type {
  MailDiagnosisMessage,
  MailDiagnosisVerdict,
  MailDiagnosisWorkflow,
  MailFilter,
  MailSubscriptionStatus,
  MailboxDiagnosis,
  MailboxDiagnosisRequest,
  MailboxReceivedPage,
  ResolvedMailFilter,
} from '../schema/mailbox';
import { eventExecutionId, isSwitchedOff } from '../usecases/RunWorkflowsForEventUseCase';
import { mailEventId, mailMessageKey } from './mailboxPolling';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * O estado de cada automação que a caixa assinou — a mesma regra de `subscribedWorkflows`, dita por
 * automação em vez de filtrada em silêncio. `found` traz as automações pelo id (as ausentes não existem mais).
 */
export const subscriptionStatusesOf = (
  mailbox: Pick<StoredMailbox, 'ownerId' | 'settings'>,
  found: ReadonlyMap<string, WorkflowDefinition>,
  deactivated: ReadonlySet<string>,
): MailSubscriptionStatus[] =>
  mailbox.settings.subscriptions.map((workflowId) => {
    const workflow = found.get(workflowId);
    if (!workflow || workflow.eventName !== MAIL_RECEIVED_EVENT) return { workflowId, name: workflow?.name ?? '', state: 'missing' };
    const state = !workflow.enabled
      ? 'off'
      : mailbox.ownerId !== null && workflow.subscribable !== true
        ? 'not-subscribable'
        : isSwitchedOff(workflow, deactivated)
          ? 'extension-inactive'
          : 'active';
    return { workflowId, name: workflow.name, state };
  });

export interface MailboxDiagnosisDeps {
  reader: IMailReader;
  password: (tenantId: string, id: string) => Promise<string | null>;
  /** As automações pelo id, ligadas ou não — a desligada também precisa aparecer, com o estado dela. */
  workflows: (tenantId: string, ids: string[]) => Promise<Map<string, WorkflowDefinition>>;
  deactivatedPluginIds: (tenantId: string) => Promise<ReadonlySet<string>>;
  /** Só lidos quando algum filtro cita configuração do escritório. */
  officeValues?: (tenantId: string) => Promise<Record<string, unknown>>;
  /** As automações a que cada mensagem foi entregue, pelas marcas de `mail_messages`. */
  deliveredTo: (tenantId: string, keys: string[]) => Promise<Map<string, string[]>>;
  executionStatuses: (tenantId: string, ids: string[]) => Promise<Map<string, WorkflowExecutionStatus>>;
  now: () => Date;
}

export type MailboxDiagnosisResult =
  | { ok: true; diagnosis: MailboxDiagnosis }
  | { ok: false; error: string; errorParams?: Record<string, string> };

const clampDays = (days: number | undefined): number =>
  days === undefined || !Number.isFinite(days)
    ? MAILBOX_DIAGNOSIS_DEFAULT_DAYS
    : Math.min(MAILBOX_DIAGNOSIS_MAX_DAYS, Math.max(1, Math.trunc(days)));

const termOf = (value: string | undefined): string | null => {
  const term = typeof value === 'string' ? value.trim().slice(0, MAILBOX_DIAGNOSIS_TERM_MAX_LENGTH) : '';
  return term === '' ? null : term;
};

interface DiagnosedWorkflow {
  status: MailSubscriptionStatus;
  resolved: ResolvedMailFilter;
}

/**
 * O veredito de UMA mensagem numa automação. A ordem é a pergunta que quem procura o e-mail faz: chegou?
 * se não, a automação estava recebendo? o filtro de hoje o aceita? e, se aceita, por que não foi entregue.
 */
export const mailDiagnosisVerdict = (input: {
  mailbox: Pick<StoredMailbox, 'cursor' | 'readingSince'>;
  uidValidity: string;
  envelope: MailEnvelope;
  workflow: DiagnosedWorkflow;
  deliveredTo: string[] | undefined;
  run: (workflowId: string) => MailDiagnosisVerdict['run'];
}): MailDiagnosisVerdict => {
  const { mailbox, uidValidity, envelope, workflow, deliveredTo } = input;
  const workflowId = workflow.status.workflowId;
  if (deliveredTo?.includes(workflowId)) return { workflowId, outcome: 'delivered', run: input.run(workflowId) };
  if (workflow.status.state !== 'active') return { workflowId, outcome: 'subscription-inactive' };
  const refusals = mailFilterRefusals(workflow.resolved.filter, envelope);
  if (refusals.length > 0) return { workflowId, outcome: 'refused', refusals };
  if (deliveredTo) return { workflowId, outcome: 'already-received' };

  const sameNumbering = mailbox.cursor !== null && mailbox.cursor.uidValidity === uidValidity;
  if (!mailbox.cursor || (sameNumbering && envelope.uid > mailbox.cursor.lastUid)) return { workflowId, outcome: 'not-read-yet' };
  const start = mailbox.readingSince;
  const beforeStart = !!start && (
    (start.uid !== null && start.uidValidity === uidValidity && envelope.uid <= start.uid)
    || (start.since !== null && envelope.date !== null && envelope.date.getTime() < Date.parse(start.since)));
  return { workflowId, outcome: beforeStart ? 'before-reading-started' : 'missed-by-earlier-filter' };
};

/**
 * Verifica, sob demanda, o que aconteceu com os e-mails recentes de uma caixa IMAP em cada automação que ela
 * alimenta (#145). Quem chama já decidiu que a pessoa pode ver a caixa.
 *
 * O que ela NÃO faz é o que a torna segura: não grava nada (a resposta vai só para quem perguntou), não
 * baixa corpo nem anexo (só cabeçalhos, com teto), não move o ponto de leitura nem entrega coisa alguma — a
 * pasta é aberta com `EXAMINE`, e `deliver`, `claim` e `release` nem fazem parte das dependências.
 *
 * Os termos da busca são os da PESSOA, e não o pré-filtro das automações: é exatamente o que o filtro
 * recusou que ela procura, e o pré-filtro do servidor esconderia isso.
 */
export const diagnoseMailbox = async (
  mailbox: StoredMailbox,
  request: MailboxDiagnosisRequest,
  deps: MailboxDiagnosisDeps,
): Promise<MailboxDiagnosisResult> => {
  if (!isPolledMailbox(mailbox.settings.source)) return { ok: false, error: '@core.automation/mailbox.diagnosis.not-imap' };
  const password = await deps.password(mailbox.tenantId, mailbox.id);
  if (!password) return { ok: false, error: '@core.automation/mailbox.failure.auth', errorParams: { name: mailbox.settings.name, detail: '' } };

  const now = deps.now();
  const days = clampDays(request.days);
  const ids = mailbox.settings.subscriptions;
  const [found, deactivated] = await Promise.all([deps.workflows(mailbox.tenantId, ids), deps.deactivatedPluginIds(mailbox.tenantId)]);
  const statuses = subscriptionStatusesOf(mailbox, found, deactivated);
  const usesSettings = [...found.values()].some((workflow) => mailFilterUsesSettings(workflow.mailFilter));
  const values = usesSettings && deps.officeValues ? await deps.officeValues(mailbox.tenantId) : {};
  const workflows: DiagnosedWorkflow[] = statuses.map((status) => ({
    status,
    resolved: resolveMailFilterWithOrigin(found.get(status.workflowId)?.mailFilter, values),
  }));

  const search: MailFilter = {
    from: termOf(request.from) ? [termOf(request.from) as string] : null,
    subject: termOf(request.subject) ? [termOf(request.subject) as string] : null,
  };
  const wanted = MAILBOX_DIAGNOSIS_MAX_MESSAGES * 2;

  let session: MailReadSession | null = null;
  try {
    session = await deps.reader.open(mailbox.settings.imap, password);
    const { uidValidity } = session.status;
    const listed = await session.listRecent(new Date(now.getTime() - days * DAY_MS), mailServerPrefilter([search]), wanted);
    // A peneira do servidor é trecho de cabeçalho; quem decide é a mesma regra do filtro, como no passo
    // `mail-search` — por isso o servidor pode devolver mais que o pedido.
    const matched = listed.filter((envelope) => matchesMailFilter(search, envelope));
    const envelopes = matched.slice(0, MAILBOX_DIAGNOSIS_MAX_MESSAGES);
    const truncated = matched.length > MAILBOX_DIAGNOSIS_MAX_MESSAGES || listed.length >= wanted;

    const keyOf = (envelope: MailEnvelope): string => mailMessageKey(mailbox.id, envelope.messageId, `uid:${uidValidity}:${envelope.uid}`);
    const delivered = await deps.deliveredTo(mailbox.tenantId, envelopes.map(keyOf));
    const executionOf = (key: string, workflowId: string): string => eventExecutionId(mailEventId(key, workflowId), workflowId);
    const executionIds = envelopes.flatMap((envelope) => {
      const key = keyOf(envelope);
      return (delivered.get(key) ?? []).filter((workflowId) => ids.includes(workflowId)).map((workflowId) => executionOf(key, workflowId));
    });
    const runs = await deps.executionStatuses(mailbox.tenantId, executionIds);

    const messages: MailDiagnosisMessage[] = envelopes.map((envelope) => {
      const key = keyOf(envelope);
      return {
        from: envelope.from,
        fromName: envelope.fromName,
        subject: envelope.subject,
        date: envelope.date ? envelope.date.toISOString() : null,
        verdicts: workflows.map((workflow) => mailDiagnosisVerdict({
          mailbox,
          uidValidity,
          envelope,
          workflow,
          deliveredTo: delivered.get(key),
          run: (workflowId) => {
            const executionId = executionOf(key, workflowId);
            return { workflowId, executionId, status: runs.get(executionId) ?? null };
          },
        })),
      };
    });

    const diagnosed: MailDiagnosisWorkflow[] = workflows.map((workflow) => ({ ...workflow.status, origin: workflow.resolved.origin }));
    return { ok: true, diagnosis: { days, checkedAt: now.toISOString(), truncated, workflows: diagnosed, messages } };
  } catch (error) {
    const reason = error instanceof MailReadError ? error.reason : 'read';
    return {
      ok: false,
      error: `@core.automation/mailbox.failure.${reason}`,
      errorParams: { name: mailbox.settings.name, detail: error instanceof Error ? error.message.slice(0, 300) : '' },
    };
  } finally {
    await session?.close().catch(() => undefined);
  }
};

export interface MailboxReceivedDeps {
  listDelivered: (tenantId: string, mailboxId: string, limit: number, afterKey: string | null) => Promise<DeliveredMessage[]>;
  workflows: (tenantId: string, ids: string[]) => Promise<Map<string, WorkflowDefinition>>;
  executionStatuses: (tenantId: string, ids: string[]) => Promise<Map<string, WorkflowExecutionStatus>>;
}

/**
 * Uma página de "Recebidos" (#145): o que a caixa entregou, com a execução de cada automação. Lê só as marcas
 * que a entrega já grava — remetente, assunto e automações do que alguma automação QUIS —, e por isso vale para
 * as duas fontes, IMAP e encaminhamento. A execução que falhou aparece como entregue e falhou, não como "não
 * processado".
 */
export const listReceived = async (
  mailbox: Pick<StoredMailbox, 'tenantId' | 'id'>,
  afterKey: string | null,
  deps: MailboxReceivedDeps,
): Promise<MailboxReceivedPage> => {
  const found = await deps.listDelivered(mailbox.tenantId, mailbox.id, MAILBOX_RECEIVED_PAGE_SIZE + 1, afterKey);
  const page = found.slice(0, MAILBOX_RECEIVED_PAGE_SIZE);
  const executionOf = (key: string, workflowId: string): string => eventExecutionId(mailEventId(key, workflowId), workflowId);
  const [workflows, runs] = await Promise.all([
    deps.workflows(mailbox.tenantId, page.flatMap((message) => message.workflowIds)),
    deps.executionStatuses(mailbox.tenantId, page.flatMap((message) => message.workflowIds.map((workflowId) => executionOf(message.key, workflowId)))),
  ]);
  return {
    lines: page.map((message) => ({
      key: message.key,
      from: message.from,
      subject: message.subject,
      date: message.date,
      receivedAt: message.receivedAt.toISOString(),
      deliveries: message.workflowIds.map((workflowId) => {
        const executionId = executionOf(message.key, workflowId);
        return { workflowId, name: workflows.get(workflowId)?.name ?? '', run: { executionId, status: runs.get(executionId) ?? null } };
      }),
    })),
    nextCursor: found.length > MAILBOX_RECEIVED_PAGE_SIZE ? page[page.length - 1].key : null,
  };
};
