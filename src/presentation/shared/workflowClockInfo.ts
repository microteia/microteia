import {
  WORKFLOW_CLOCK_MAX_ATTEMPTS,
  WORKFLOW_CLOCK_TICK_MINUTES,
  WORKFLOW_CLOCK_TIMEOUT_SECONDS,
} from '../../domain/schema/workflowClock';
import type {
  WorkflowClockAttempt,
  WorkflowClockLastRun,
  WorkflowClockSkipReason,
  WorkflowClockStatus,
} from '../../domain/schema/workflowClock';

export interface ClockMessage {
  message: string;
  messageParams?: Record<string, string>;
}

export interface WorkflowClockInfo {
  warning: ClockMessage | null;
  lines: ClockMessage[];
  lastRunEventId: string | null;
}

export interface WorkflowClockInfoInput {
  kind: 'schedule' | 'dateReached';
  enabled: boolean;
  loaded: boolean;
  status: WorkflowClockStatus | null;
  triggerPending: boolean;
  savedAt: Date;
  now: Date;
  expected: { at: Date; timeZone: string } | null;
  format: (instant: Date, timeZone: string) => string;
}

export const CLOCK_SETTLE_MS = 60_000;

const SKIP_MESSAGES: Record<WorkflowClockSkipReason, string> = {
  'owners-deactivated': '@core.automation/workflow.clock.skipped.owners-deactivated',
  'date-field-missing': '@core.automation/workflow.clock.skipped.date-field-missing',
};

/** A falha que não chegou a ser capturada (a instância morreu) é dita como tal, e não como texto vazio. */
const failureParam = (failure: string | null | undefined): string => failure ?? '@core.automation/workflow.clock.failure.unknown';

const failedRunMessage = (
  kind: WorkflowClockInfoInput['kind'],
  run: WorkflowClockLastRun,
  timeZone: string,
  format: WorkflowClockInfoInput['format'],
): ClockMessage => ({
  message: kind === 'dateReached' ? '@core.automation/workflow.clock.failed.date' : '@core.automation/workflow.clock.failed',
  messageParams: {
    scheduled: format(run.scheduledFor, timeZone),
    ran: format(run.ranAt, timeZone),
    attempts: String(run.attempts ?? WORKFLOW_CLOCK_MAX_ATTEMPTS),
    failure: failureParam(run.failure),
  },
});

/**
 * A tentativa que o relógio acabou de reservar e que ainda não falhou está RODANDO. Todo disparo passa
 * por uma reserva (#131): acusá-la como falha piscaria um alarme a cada execução normal.
 */
const isRunning = (attempt: WorkflowClockAttempt, status: WorkflowClockStatus, now: Date): boolean =>
  attempt.count === 1
  && attempt.lastFailure === null
  && !!status.updatedAt
  && now.getTime() - status.updatedAt.getTime() < WORKFLOW_CLOCK_TIMEOUT_SECONDS * 1000;

const retryMessage = (attempt: WorkflowClockAttempt, status: WorkflowClockStatus, format: WorkflowClockInfoInput['format']): ClockMessage => ({
  message: attempt.count >= WORKFLOW_CLOCK_MAX_ATTEMPTS
    ? '@core.automation/workflow.clock.retrying.last'
    : '@core.automation/workflow.clock.retrying',
  messageParams: {
    scheduled: format(attempt.scheduledFor, status.timeZone),
    when: format(status.nextRunAt, status.timeZone),
    attempts: String(attempt.count),
    max: String(WORKFLOW_CLOCK_MAX_ATTEMPTS),
    failure: failureParam(attempt.lastFailure),
  },
});

const lastRunLine = (
  kind: WorkflowClockInfoInput['kind'],
  run: WorkflowClockLastRun | null,
  timeZone: string,
  format: WorkflowClockInfoInput['format'],
): ClockMessage => {
  if (!run) return { message: '@core.automation/workflow.clock.never' };
  const scheduled = format(run.scheduledFor, timeZone);
  if (run.outcome === 'failed') return failedRunMessage(kind, run, timeZone, format);
  if (run.outcome === 'skipped') {
    return {
      message: run.skipReason ? SKIP_MESSAGES[run.skipReason] : '@core.automation/workflow.clock.skipped',
      messageParams: { scheduled },
    };
  }
  const ran = format(run.ranAt, timeZone);
  if (kind === 'dateReached') {
    return {
      message: '@core.automation/workflow.clock.last-checked',
      messageParams: { scheduled, ran, records: String(run.records ?? 0) },
    };
  }
  return { message: '@core.automation/workflow.clock.last-fired', messageParams: { scheduled, ran } };
};

/**
 * O que a tela da automação diz sobre o relógio do SERVIDOR — e não sobre a prévia calculada no
 * navegador. É o que responde "rodou ou não, e por quê?" sem log: o próximo disparo que o servidor
 * gravou, o último que ele fez (ou pulou, com o motivo), e o aviso quando o servidor e a declaração
 * salva discordam.
 *
 * Logo depois de salvar, o servidor ainda está recalculando: durante `CLOCK_SETTLE_MS` a ausência e a
 * divergência não são acusadas, para não piscar um alarme que se desfaz sozinho.
 *
 * A ocorrência em nova tentativa (#131) é o aviso, e vem antes de tudo: enquanto ela existe, `nextRunAt` é
 * a hora da próxima tentativa, e não acusa divergência nenhuma. A ocorrência desistida é aviso enquanto é
 * a última — até a seguinte disparar.
 */
export const buildWorkflowClockInfo = (input: WorkflowClockInfoInput): WorkflowClockInfo | null => {
  if (!input.enabled) {
    return { warning: null, lines: [{ message: '@core.automation/workflow.clock.inactive' }], lastRunEventId: null };
  }
  if (!input.loaded) return null;

  const { status } = input;
  const pending: ClockMessage[] = input.triggerPending ? [{ message: '@core.automation/workflow.clock.pending' }] : [];
  const settling = input.now.getTime() - input.savedAt.getTime() < CLOCK_SETTLE_MS
    && (!status?.updatedAt || status.updatedAt.getTime() < input.savedAt.getTime());

  if (!status) {
    return settling
      ? { warning: null, lines: [{ message: '@core.automation/workflow.clock.syncing' }, ...pending], lastRunEventId: null }
      : { warning: { message: '@core.automation/workflow.clock.missing' }, lines: pending, lastRunEventId: null };
  }

  const zone = status.timeZone;
  const when = input.format(status.nextRunAt, zone);
  const due = status.nextRunAt.getTime() <= input.now.getTime();
  const run = status.lastRun;
  const runLine = lastRunLine(input.kind, run, zone, input.format);
  const lastRunEventId = run?.outcome === 'fired' ? run.eventId : null;

  const { attempt } = status;
  if (attempt) {
    if (isRunning(attempt, status, input.now)) {
      return {
        warning: null,
        lines: [
          { message: '@core.automation/workflow.clock.running', messageParams: { scheduled: input.format(attempt.scheduledFor, zone) } },
          runLine,
          ...pending,
        ],
        lastRunEventId,
      };
    }
    return { warning: retryMessage(attempt, status, input.format), lines: [runLine, ...pending], lastRunEventId };
  }

  const nextLine: ClockMessage = due
    ? { message: '@core.automation/workflow.clock.due', messageParams: { when, minutes: String(WORKFLOW_CLOCK_TICK_MINUTES) } }
    : { message: '@core.automation/workflow.clock.next', messageParams: { when } };

  const diverges = !due && !settling && !!input.expected && input.expected.at.getTime() !== status.nextRunAt.getTime();
  if (diverges && input.expected) {
    return {
      warning: {
        message: '@core.automation/workflow.clock.diverges',
        messageParams: { server: when, expected: input.format(input.expected.at, input.expected.timeZone) },
      },
      lines: [nextLine, runLine, ...pending],
      lastRunEventId,
    };
  }
  if (run?.outcome === 'failed') return { warning: runLine, lines: [nextLine, ...pending], lastRunEventId };
  return { warning: null, lines: [nextLine, runLine, ...pending], lastRunEventId };
};
