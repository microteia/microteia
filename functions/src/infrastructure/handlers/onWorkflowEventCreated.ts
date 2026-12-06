import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { isOrganizationSuspended } from '../organization/organizationSuspension';
import { getDI } from '../di/container';
import type { WorkflowEvent } from '../../domain/entities/Workflow';
import { normalizeFirestoreValue } from '../../domain/services/normalizeFirestoreValue';
import { actorFromPublished } from '../../domain/engine/workflowActor';
import { resumeWaitsForEvent } from '../../domain/services/workflowWaits';
import { officeSetting } from '../settings/officeSettings';
import {
  WORKFLOW_EVENT_TIMEOUT_CEILING_SECONDS,
  workflowBudgetProperty,
  workflowDeadlineAt,
} from '../../domain/schema/workflowBudget';
import { WORKFLOW_RUNNER_MEMORY } from '../workflow/workflowRunnerOptions';
import { RETRIED_EVENT_OPTIONS, isTooOldToRetry } from './shared/retriedEvent';

/**
 * Escuta a criação de documentos em `tenants/{tenantId}/workflow_events/{eventId}` — o Event
 * Bus do Workflow Engine. Qualquer módulo publica um evento gravando aqui (via
 * `publishEvent()`); esta function é a única assinante e nunca conhece quem publicou.
 * Cada workflow tem seu próprio isolamento de falha.
 *
 * Reentregue (#110). Cada automação do evento tem a execução reservada com identidade fixa
 * (`eventExecutionId`), e a reentrega roda só as que não chegaram a ser reservadas — as que caíram antes
 * de começar, e as seguintes à que derrubou a instância. A que caiu NO MEIO não roda de novo: os passos
 * dela podem ter tido efeito fora do Firebase, e o relógio a fecha como interrompida (`closeAbandoned`).
 */
export const onWorkflowEventCreated = onDocumentCreated(
  {
    document: 'tenants/{tenantId}/workflow_events/{eventId}',
    ...RETRIED_EVENT_OPTIONS,
    // O TETO, igual para todo escritório; quanto dele cada um usa é a configuração
    // `automation.budget.eventSeconds`. Ver `workflowBudget.ts`.
    timeoutSeconds: WORKFLOW_EVENT_TIMEOUT_CEILING_SECONDS,
    memory: WORKFLOW_RUNNER_MEMORY,
  },
  async (rawEvent) => {
    const startedAt = Date.now();
    const { tenantId, eventId } = rawEvent.params;
    const snapshot = rawEvent.data;
    if (!snapshot) return;
    if (isTooOldToRetry(rawEvent.time)) {
      console.warn(`[workflow] Evento ${tenantId}/${eventId} descartado depois da janela de reentrega.`);
      return;
    }
    // O escritório suspenso (#121) não roda automação nem retoma espera: o evento é descartado, e não
    // guardado para depois — reativar não pode disparar de uma vez tudo o que aconteceu enquanto isso.
    if (await isOrganizationSuspended(tenantId)) {
      console.warn(`[workflow] Evento ${tenantId}/${eventId} descartado: escritório suspenso.`);
      return;
    }
    const failures: unknown[] = [];

    try {
      const data = snapshot.data();
      const workflowEvent: WorkflowEvent = {
        id: eventId,
        tenantId,
        name: data.name,
        payload: normalizeFirestoreValue(data.payload ?? {}),
        timestamp: data.timestamp?.toDate?.() ?? new Date(),
        ...(typeof data.target === 'string' && data.target ? { target: data.target } : {}),
      };

      await getDI().ensureWorkflowStepsRegistered();
      const budget = await officeSetting(tenantId, workflowBudgetProperty('event'));
      await getDI().getRunWorkflowsForEventUseCase().execute(workflowEvent, actorFromPublished(data.actor), {
        deadlineAt: workflowDeadlineAt('event', startedAt, budget),
      });
    } catch (error) {
      console.error(`[workflow] Falha ao processar evento ${tenantId}/${eventId}; ele será reentregue:`, error);
      failures.push(error);
    }

    // Isolado do resto: uma automação que falhou acima não pode deixar parada para sempre a execução
    // que esperava justamente este evento (passo `wait-for`).
    try {
      const data = snapshot.data();
      const clock = getDI().getWorkflowClockDeps();
      const resume = clock.resume;
      if (resume) await resumeWaitsForEvent(
        {
          id: eventId,
          tenantId,
          name: data.name,
          payload: normalizeFirestoreValue(data.payload ?? {}),
          timestamp: data.timestamp?.toDate?.() ?? new Date(),
        },
        { clockRepository: clock.repository, services: getDI().getWorkflowServices(), resume },
      );
    } catch (error) {
      console.error(`[workflow] Falha ao retomar esperas do evento ${tenantId}/${eventId}; ele será reentregue:`, error);
      failures.push(error);
    }
    // A retomada reserva cada espera antes de continuá-la (`annotateResume`), então a reentrega não repete
    // a que já voltou a rodar.
    if (failures.length > 0) throw failures[0];
  },
);
