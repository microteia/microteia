import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getDI } from '../di/container';
import { isClockedDefinition, runWorkflowClockRound, syncWorkflowClockEntry } from '../../domain/services/workflowClock';
import type { ClockedDefinition } from '../../domain/services/workflowClock';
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
import { isOrganizationGone } from '../organization/organizationSuspension';

const REGION = 'southamerica-east1';

/**
 * Quantas voltas uma execução do relógio dá antes de devolver o turno. Uma volta cheia (o lote inteiro
 * vencido) é sinal de atraso acumulado, e a seguinte começa na hora; o teto impede que uma execução
 * ocupe o intervalo da próxima.
 */
const MAX_ROUNDS_PER_TICK = 5;

/**
 * Tempo depois do qual a execução não começa outra volta. Uma volta de gatilho de data trata páginas de
 * registros; o que sobrar continua vencido e é da execução seguinte, em vez de estourar o timeout no meio.
 */
const TICK_BUDGET_MS = 150_000;

/** Quantas aprovações vencidas de lembrete uma volta lembra. O resto fica para a próxima. */
const APPROVAL_REMINDER_SWEEP_LIMIT = 100;

/** Quantos pedidos HTTP vencidos uma volta devolve à fila. O resto fica para a próxima. */
const HTTP_DISPATCH_SWEEP_LIMIT = 200;

/** Pais por passada; a marca que sobrar fica para a passada seguinte. */
const AGGREGATE_CLAIM_SWEEP_LIMIT = 50;

/** Quantas execuções abandonadas uma volta fecha. O resto fica para a próxima. */
const ABANDONED_RUN_SWEEP_LIMIT = 100;

/**
 * Teto da varredura do histórico vencido numa passada. Ela roda DEPOIS das voltas do relógio, e o que
 * não couber fica para a hora seguinte: o histórico pode passar umas horas do prazo, a automação de
 * horário não pode atrasar.
 */
const HISTORY_PURGE_BUDGET_MS = 30_000;

/** Até onde a execução do relógio pode ir, com folga para o `timeoutSeconds` de 240. */
const TICK_DEADLINE_MS = 200_000;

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
 */
export const runWorkflowClock = onSchedule(
  { schedule: `every ${WORKFLOW_CLOCK_TICK_MINUTES} minutes`, region: REGION, timeoutSeconds: WORKFLOW_CLOCK_TIMEOUT_SECONDS, memory: WORKFLOW_RUNNER_MEMORY },
  async () => {
    // A fila do passo HTTP assíncrono pega carona neste relógio em vez de ter um agendador próprio: é
    // uma consulta e algumas gravações, e o escritório que não usa a fila paga só a consulta vazia.
    // Isolada no try — a fila com defeito não pode atrasar automação de horário nenhuma.
    try {
      const requeued = await getDI().getHttpDispatchRepository().requeueDue(new Date(), HTTP_DISPATCH_SWEEP_LIMIT);
      if (requeued > 0) console.log(`[workflow-clock] ${requeued} pedido(s) HTTP de volta à fila`);
    } catch (error) {
      console.error('[workflow-clock] Falha ao devolver pedidos HTTP à fila:', error);
    }

    // O lembrete das aprovações pega a mesma carona, também isolado: um aviso com defeito não pode atrasar
    // o relógio, e a aprovação que não lembrou continua valendo até o prazo.
    try {
      const di = getDI();
      const reminded = await remindDueApprovals(
        { tasks: di.getWorkflowTaskRepository(), dispatch: di.getDispatchNotificationUseCase(), now: () => new Date() },
        APPROVAL_REMINDER_SWEEP_LIMIT,
      );
      if (reminded > 0) console.log(`[workflow-clock] ${reminded} aprovação(ões) lembrada(s)`);
    } catch (error) {
      console.error('[workflow-clock] Falha ao lembrar aprovações:', error);
    }
    // O escalonamento, na mesma carona e com o mesmo isolamento.
    try {
      const di = getDI();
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
      if (escalated > 0) console.log(`[workflow-clock] ${escalated} aprovação(ões) escalonada(s)`);
    } catch (error) {
      console.error('[workflow-clock] Falha ao escalonar aprovações:', error);
    }

    // A execução que a plataforma derrubou (memória, tempo) ficava `RUNNING` sem fim, e sem o motivo:
    // fechada aqui, ela aparece como falha no histórico, e "Reexecutar" — que recusa a que ainda corre —
    // volta a valer para ela. Mesma carona, mesmo isolamento.
    try {
      const now = new Date();
      const closed = await getDI().getExecutionHistoryRetention()
        .closeAbandoned(abandonedRunStartedBefore(now), now, ABANDONED_RUN_MESSAGE, ABANDONED_RUN_SWEEP_LIMIT);
      if (closed > 0) console.log(`[workflow-clock] ${closed} execução(ões) interrompida(s) fechada(s) como falha`);
    } catch (error) {
      console.error('[workflow-clock] Falha ao fechar execuções interrompidas:', error);
    }

    // O agregado que uma instância derrubada deixou pela metade, depois que as reentregas desistiram
    // (#80). Mesma carona, mesmo isolamento: o escritório sem marca paga só a consulta vazia.
    try {
      const swept = await sweepStaleAggregateClaims(getDI().getAggregateRecomputeDeps(), AGGREGATE_CLAIM_SWEEP_LIMIT);
      if (swept.recomputed + swept.released + swept.failed > 0) {
        console.log(`[workflow-clock] agregados: ${swept.recomputed} pai(s) recalculado(s), ${swept.released} marca(s) sem agregado, ${swept.failed} falha(s)`);
      }
    } catch (error) {
      console.error('[workflow-clock] Falha ao varrer os agregados pendentes:', error);
    }

    const deps = getDI().getWorkflowClockDeps();
    const startedAt = Date.now();
    for (let round = 0; round < MAX_ROUNDS_PER_TICK && Date.now() - startedAt < TICK_BUDGET_MS; round += 1) {
      // As novas tentativas rodam uma a uma (#131): o prazo impede que uma fila delas estoure o timeout.
      const result = await runWorkflowClockRound(deps, { deadline: new Date(startedAt + TICK_BUDGET_MS) });
      if (result.fired + result.failed > 0) {
        console.log(`[workflow-clock] volta ${round + 1}: ${result.fired} tratada(s), ${result.stale} já tratada(s), ${result.failed} falha(s)`);
      }
      if (!result.saturated) break;
    }

    // A retenção do histórico pega a mesma carona, uma vez por hora (a passada cujo minuto cai no
    // primeiro intervalo), e por último: o que ela não apagar agora apaga na hora seguinte.
    const now = new Date();
    if (!isHistoryPurgeTick(now)) return;
    try {
      const deadline = Math.min(Date.now() + HISTORY_PURGE_BUDGET_MS, startedAt + TICK_DEADLINE_MS);
      const purge = await getDI().getExecutionHistoryRetention().purgeExpired(now, () => Date.now() < deadline);
      if (purge.deleted > 0 || !purge.complete) {
        console.log(`[workflow-clock] ${purge.deleted} histórico(s) de execução vencido(s) apagado(s)${purge.complete ? '' : ' — o resto na próxima hora'}`);
      }
    } catch (error) {
      console.error('[workflow-clock] Falha ao apagar o histórico de execução vencido:', error);
    }
  },
);
