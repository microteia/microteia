import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getDI } from '../di/container';
import { isClockedDefinition, runWorkflowClockRound, syncWorkflowClockEntry } from '../../domain/services/workflowClock';
import type { ClockedDefinition } from '../../domain/services/workflowClock';
import { runClockTick } from '../../domain/services/workflowClockTick';
import type { ClockTickSweep } from '../../domain/services/workflowClockTick';
import { WORKFLOW_CLOCK_TICK_MINUTES, WORKFLOW_CLOCK_TIMEOUT_SECONDS } from '../../domain/schema/workflowClock';
import {
  ABANDONED_RUN_MESSAGE,
  abandonedRunStartedBefore,
  isHistoryPurgeTick,
} from '../../domain/services/executionHistory';
import { versionArtifactOnWrite, versionWorkflowOnWrite } from '../../domain/services/workflowVersions';
import { SCRIPT_VERSION_CONTENT_KEYS } from '../../domain/schema/workflowVersion';
import { escalateDueApprovals, remindDueApprovals } from '../../domain/services/approvalReminders';
import { FirestoreNotificationDirectory } from '../../data/repositories/FirestoreNotificationRepositories';
import { getDb } from '../firebase/initFirebase';
import { WORKFLOW_RUNNER_MEMORY } from '../workflow/workflowRunnerOptions';
import { sweepStaleAggregateClaims } from '../../domain/services/recomputeAggregates';
import { RETRIED_EVENT_OPTIONS, isLateDelivery, isTooOldToRetry, runRetriedEvent } from './shared/retriedEvent';
import { ASSISTANT_UPLOAD_RETENTION_DAYS } from '../../domain/schema/assistant/assistantFile';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const REGION = 'southamerica-east1';

/** Quantas aprovações vencidas de lembrete uma volta lembra. O resto fica para a próxima. */
const APPROVAL_REMINDER_SWEEP_LIMIT = 100;

/** Quantos pedidos HTTP vencidos uma volta devolve à fila. O resto fica para a próxima. */
const HTTP_DISPATCH_SWEEP_LIMIT = 200;

/** Pais por passada; a marca que sobrar fica para a passada seguinte. */
const AGGREGATE_CLAIM_SWEEP_LIMIT = 50;

/** Quantas execuções abandonadas uma volta fecha. O resto fica para a próxima. */
const ABANDONED_RUN_SWEEP_LIMIT = 100;

/**
 * Teto da varredura do histórico vencido numa passada. Ela roda por último, e o que não couber fica para
 * a hora seguinte: o histórico pode passar umas horas do prazo, a automação de horário não pode atrasar.
 */
const HISTORY_PURGE_BUDGET_MS = 30_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Mantém o relógio de cada automação de acordo com a definição dela. A definição é gravada pelo
 * navegador (o editor e a instalação de extensão), e o próximo disparo é calculado AQUI — um número que
 * decide quando o kernel age não pode vir de quem grava pelo cliente.
 *
 * Gravação de automação que não é nem foi de horário sai sem ler nada.
 */
export const syncWorkflowClock = onDocumentWritten(
  { document: 'tenants/{tenantId}/workflow_definitions/{definitionId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const before = event.data?.before.data() as ClockedDefinition | undefined;
    const written = event.data?.after.data() as ClockedDefinition | undefined;
    if (!isClockedDefinition(before) && !isClockedDefinition(written)) return;

    const { tenantId, definitionId } = event.params;

    if (await isOrganizationGone(tenantId)) return;
    try {
      // A entrega atrasada acerta o relógio pela definição de AGORA, não pela foto do evento (#109).
      const after = isLateDelivery(event.time)
        ? ((await getDb().doc(`tenants/${tenantId}/workflow_definitions/${definitionId}`).get()).data() as ClockedDefinition | undefined)
        : written;
      await syncWorkflowClockEntry(tenantId, definitionId, after ?? null, getDI().getWorkflowClockDeps());
    } catch (error) {
      console.error(`[workflow-clock] Falha ao acertar o relógio de ${tenantId}/${definitionId}:`, error);
      if (!isTooOldToRetry(event.time)) throw error;
    }
  },
);

/**
 * Numera a automação a cada mudança de conteúdo e guarda a versão (`versionWorkflowOnWrite`). Um gatilho
 * próprio, e não dentro do `syncWorkflowClock`, porque aquele sai cedo para toda automação que não é de
 * horário — e toda automação tem versão.
 */
export const versionWorkflowDefinition = onDocumentWritten(
  { document: 'tenants/{tenantId}/workflow_definitions/{definitionId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const { tenantId, definitionId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runRetriedEvent('workflow-version', `${tenantId}/${definitionId}`, event.time, () => versionWorkflowOnWrite(
      tenantId,
      definitionId,
      event.data?.before.data(),
      event.data?.after.data(),
      getDI().getWorkflowVersionRepository(),
      event.id,
    ));
  },
);

/**
 * Numera o SCRIPT a cada mudança de código ou de contrato, pelo mesmo caminho da automação. A retomada de
 * uma execução NÃO é presa à versão do script — ele é resolvido na hora, e a mudança vira aviso (ver
 * `changedDependencies`) —; a versão é o histórico e a restauração.
 */
export const versionScript = onDocumentWritten(
  { document: 'tenants/{tenantId}/scripts/{scriptId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const { tenantId, scriptId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runRetriedEvent('script-version', `${tenantId}/${scriptId}`, event.time, () => versionArtifactOnWrite(
      tenantId,
      scriptId,
      event.data?.before.data(),
      event.data?.after.data(),
      SCRIPT_VERSION_CONTENT_KEYS,
      getDI().getScriptVersionRepository(),
      event.id,
    ));
  },
);

/**
 * O RELÓGIO do kernel — um job do Cloud Scheduler para o projeto inteiro. Ele não conhece escritório
 * nem extensão: pergunta quais automações temporais venceram e publica o evento de cada uma, com alvo.
 * Onde a extensão não está instalada não há definição, e onde está desativada o motor recusa o evento.
 *
 * As varreduras que pegam carona vêm DEPOIS das voltas, cada uma só se ainda houver tempo (#131) — ver
 * `runClockTick`.
 */
export const runWorkflowClock = onSchedule(
  { schedule: `every ${WORKFLOW_CLOCK_TICK_MINUTES} minutes`, region: REGION, timeoutSeconds: WORKFLOW_CLOCK_TIMEOUT_SECONDS, memory: WORKFLOW_RUNNER_MEMORY, ...EVENT_TRIGGER_CPU },
  async () => {
    const di = getDI();
    const deps = di.getWorkflowClockDeps();
    // A retenção do histórico roda uma vez por hora (a passada cujo minuto cai no primeiro intervalo), e por
    // último: o que ela não apagar agora apaga na hora seguinte.
    const purgeTick = isHistoryPurgeTick(new Date());

    const sweeps: ClockTickSweep[] = [
      // A fila do passo HTTP assíncrono pega carona neste relógio em vez de ter um agendador próprio: é
      // uma consulta e algumas gravações, e o escritório que não usa a fila paga só a consulta vazia.
      {
        label: 'http-dispatch',
        run: async () => {
          const requeued = await di.getHttpDispatchRepository().requeueDue(new Date(), HTTP_DISPATCH_SWEEP_LIMIT);
          return requeued > 0 ? `${requeued} HTTP request(s) back in the queue` : null;
        },
      },
      // O lembrete das aprovações: a aprovação que não lembrou continua valendo até o prazo.
      {
        label: 'approval-reminders',
        run: async () => {
          const reminded = await remindDueApprovals(
            { tasks: di.getWorkflowTaskRepository(), dispatch: di.getDispatchNotificationUseCase(), now: () => new Date() },
            APPROVAL_REMINDER_SWEEP_LIMIT,
          );
          return reminded > 0 ? `${reminded} approval(s) reminded` : null;
        },
      },
      {
        label: 'approval-escalation',
        run: async () => {
          const directory = new FirestoreNotificationDirectory(getDb());
          const escalated = await escalateDueApprovals(
            {
              tasks: di.getWorkflowTaskRepository(),
              dispatch: di.getDispatchNotificationUseCase(),
              now: () => new Date(),
              memberIdsGranting: (tenantId, permission, limit) => directory.memberIdsGranting(tenantId, permission, limit),
            },
            APPROVAL_REMINDER_SWEEP_LIMIT,
          );
          return escalated > 0 ? `${escalated} approval(s) escalated` : null;
        },
      },
      // A execução que a plataforma derrubou (memória, tempo) ficava `RUNNING` sem fim, e sem o motivo:
      // fechada aqui, ela aparece como falha no histórico, e "Reexecutar" — que recusa a que ainda corre —
      // volta a valer para ela.
      {
        label: 'abandoned-runs',
        run: async () => {
          const now = new Date();
          const closed = await di.getExecutionHistoryRetention()
            .closeAbandoned(abandonedRunStartedBefore(now), now, ABANDONED_RUN_MESSAGE, ABANDONED_RUN_SWEEP_LIMIT);
          return closed > 0 ? `${closed} interrupted run(s) closed as failed` : null;
        },
      },
      // O agregado que uma instância derrubada deixou pela metade, depois que as reentregas desistiram
      // (#80). O escritório sem marca paga só a consulta vazia.
      {
        label: 'aggregate-claims',
        run: async () => {
          const swept = await sweepStaleAggregateClaims(di.getAggregateRecomputeDeps(), AGGREGATE_CLAIM_SWEEP_LIMIT);
          return swept.recomputed + swept.released + swept.failed > 0
            ? `aggregates: ${swept.recomputed} parent(s) recomputed, ${swept.released} claim(s) without aggregate, ${swept.failed} failure(s)`
            : null;
        },
      },
      ...(purgeTick
        ? [{
          label: 'history-purge',
          run: async (tickDeadline: number) => {
            const deadline = Math.min(Date.now() + HISTORY_PURGE_BUDGET_MS, tickDeadline);
            const purge = await di.getExecutionHistoryRetention().purgeExpired(new Date(), () => Date.now() < deadline);
            return purge.deleted > 0 || !purge.complete
              ? `${purge.deleted} expired run history record(s) deleted${purge.complete ? '' : '; the rest next hour'}`
              : null;
          },
        },
        // Os arquivos mandados ao assistente (#162), por prazo: o que nunca chegou a uma conversa também vence.
        // A instalação que não usa paga uma listagem vazia por hora.
        {
          label: 'assistant-uploads',
          run: async (tickDeadline: number) => {
            const before = new Date(Date.now() - ASSISTANT_UPLOAD_RETENTION_DAYS * DAY_MS);
            const purge = await di.getAssistantUploadStore().purgeSentBefore(before, () => Date.now() < tickDeadline);
            return purge.deleted > 0 || !purge.complete
              ? `${purge.deleted} expired assistant file(s) deleted${purge.complete ? '' : '; the rest next hour'}`
              : null;
          },
        }]
        : [])
    ];

    await runClockTick({
      now: () => Date.now(),
      round: (options) => runWorkflowClockRound(deps, options),
      sweeps,
      logger: { log: (message) => console.log(message), error: (message, error) => console.error(message, error) },
    });
  },
);
