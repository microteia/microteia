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
  region: 'southamerica-east1',
  retry: true,
  concurrency: 1,
} as const;

/** O mesmo teto dos backfills: uma conferência que falha sempre igual não vira reentrega sem fim. */
export const SCHEMA_CHANGE_MAX_EVENT_AGE_MS = 15 * 60_000;

/**
 * Roda a conferência e RELANÇA a falha, que é o que pede a reentrega. Passado o teto de idade, o evento é
 * descartado com aviso — a próxima gravação de tela confere de novo.
 */
export const runSchemaChangeReconciler = async (
  label: string,
  tenantId: string,
  eventTime: string,
  reconcile: () => Promise<unknown>,
  now: () => number = Date.now,
): Promise<void> => {
  if (now() - new Date(eventTime).getTime() > SCHEMA_CHANGE_MAX_EVENT_AGE_MS) {
    console.warn(`[${label}] Evento de ${eventTime} descartado para ${tenantId}: passou do teto de reentrega.`);
    return;
  }
  try {
    await reconcile();
  } catch (error) {
    console.error(`[${label}] Falha ao conferir ${tenantId}:`, error);
    throw error;
  }
};
