import { RETRIED_EVENT_MAX_AGE_MS, RETRIED_EVENT_OPTIONS, runRetriedEvent } from './retriedEvent';

/**
 * As opções de quem CONFERE o escritório a cada mudança de declaração (tela, extensão instalada).
 *
 * Cada execução relê o escritório inteiro — todas as telas e o pacote de cada extensão —, e uma
 * atualização de pacotes grava várias telas de uma vez. Com a concorrência padrão (até 80 eventos por
 * instância), dez execuções caíam na mesma instância de 256 MiB, cada uma com a sua cópia, e a instância
 * era derrubada antes de qualquer `catch` (#106). Uma por instância custa partidas a frio numa rajada;
 * em troca, a memória de uma conferência é a de uma leitura.
 *
 * E o evento que se perde não volta sozinho: a conferência só roda de novo na próxima gravação de tela.
 * Por isso a reentrega — toda conferência compara o declarado com o aplicado e grava só a diferença, e
 * repeti-la custa leituras, não um estado diferente.
 */
export const SCHEMA_CHANGE_TRIGGER_OPTIONS = {
  ...RETRIED_EVENT_OPTIONS,
  concurrency: 1,
} as const;

export const SCHEMA_CHANGE_MAX_EVENT_AGE_MS = RETRIED_EVENT_MAX_AGE_MS;

/** A conferência como gatilho reentregue: relança a falha e descarta a entrega velha. */
export const runSchemaChangeReconciler = (
  label: string,
  tenantId: string,
  eventTime: string,
  reconcile: () => Promise<unknown>,
  now: () => number = Date.now,
): Promise<void> => runRetriedEvent(label, tenantId, eventTime, reconcile, { now });
