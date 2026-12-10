import type { WorkflowClockRoundResult, WorkflowClockRoundOptions } from './workflowClock';
import { operationalSignalLine } from './operationalSignals';

/**
 * Quantas voltas uma execução do relógio dá antes de devolver o turno. Uma volta cheia (o lote inteiro
 * vencido) é sinal de atraso acumulado, e a seguinte começa na hora; o teto impede que uma execução
 * ocupe o intervalo da próxima.
 */
export const MAX_ROUNDS_PER_TICK = 5;

/**
 * Tempo depois do qual a execução não começa outra volta. Uma volta de gatilho de data trata páginas de
 * registros; o que sobrar continua vencido e é da execução seguinte, em vez de estourar o timeout no meio.
 */
export const TICK_BUDGET_MS = 150_000;

/** Até onde a execução do relógio pode ir, com folga para o `timeoutSeconds` de 240. */
export const TICK_DEADLINE_MS = 200_000;

/**
 * O tempo que precisa sobrar até `TICK_DEADLINE_MS` para uma varredura começar. Cada uma tem teto de
 * itens, não de tempo: começar uma no fim do prazo é o que levaria a execução ao timeout.
 */
export const SWEEP_MIN_REMAINING_MS = 30_000;

/** Uma varredura que pega carona no relógio. Devolve a linha de log do que fez, ou `null` se nada. */
export interface ClockTickSweep {
  label: string;
  run(deadline: number): Promise<string | null>;
}

export interface ClockTickDeps {
  /** Milissegundos desde a época — o relógio da execução, injetado para o teste. */
  now(): number;
  round(options: WorkflowClockRoundOptions): Promise<WorkflowClockRoundResult>;
  sweeps: readonly ClockTickSweep[];
  logger: { log(message: string): void; error(message: string, error?: unknown): void };
}

export interface ClockTickResult {
  rounds: number;
  sweeps: string[];
  skipped: string[];
}

/**
 * Uma execução do relógio (#131): as voltas PRIMEIRO, e as varreduras de carona depois, cada uma só se
 * ainda houver tempo.
 *
 * Antes era o contrário, e o prazo das voltas só começava a contar depois das cinco varreduras: uma
 * varredura pesada atrasava toda automação de horário e de data, e o tempo dela não entrava em orçamento
 * nenhum. As voltas agora têm limite próprio — a ocorrência que falha desiste depois de
 * `WORKFLOW_CLOCK_MAX_ATTEMPTS` —, e as varreduras não; por isso o relógio vem antes.
 *
 * Cada parte é isolada: uma volta que lança (a consulta do relógio fora do ar) não impede as varreduras,
 * e uma varredura que lança não impede a seguinte. A memória não se isola num processo: o teto de itens
 * de cada varredura continua sendo o que a limita.
 */
export const runClockTick = async (deps: ClockTickDeps): Promise<ClockTickResult> => {
  const startedAt = deps.now();
  const result: ClockTickResult = { rounds: 0, sweeps: [], skipped: [] };

  try {
    while (result.rounds < MAX_ROUNDS_PER_TICK && deps.now() - startedAt < TICK_BUDGET_MS) {
      const round = await deps.round({ deadline: new Date(startedAt + TICK_BUDGET_MS) });
      result.rounds += 1;
      if (round.fired + round.failed > 0) {
        deps.logger.log(
          `[workflow-clock] volta ${result.rounds}: ${round.fired} tratada(s), ${round.stale} já tratada(s), ${round.failed} falha(s)`,
        );
      }
      if (!round.saturated) break;
    }
  } catch (error) {
    // Sinal operacional (#137): o tique segue e responde 2xx, então nem a desistência (que é por entrada)
    // nem a ausência de sucesso enxergam uma volta que falha INTEIRA — a consulta das vencidas quebrada
    // pararia toda automação de horário em silêncio. Uma linha só, com a pilha dentro, para o JSON valer.
    deps.logger.error(operationalSignalLine('workflow.clock.round-failed', '[workflow-clock] Falha na volta do relógio', {
      rounds: result.rounds,
      failure: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? (error.stack ?? null) : null,
    }));
  }

  const deadline = startedAt + TICK_DEADLINE_MS;
  for (const sweep of deps.sweeps) {
    if (deadline - deps.now() < SWEEP_MIN_REMAINING_MS) {
      result.skipped.push(sweep.label);
      continue;
    }
    try {
      const line = await sweep.run(deadline);
      result.sweeps.push(sweep.label);
      if (line) deps.logger.log(`[workflow-clock] ${line}`);
    } catch (error) {
      deps.logger.error(`[workflow-clock] Falha na varredura "${sweep.label}":`, error);
    }
  }
  if (result.skipped.length > 0) {
    deps.logger.log(`[workflow-clock] sem tempo nesta passada, ficam para a próxima: ${result.skipped.join(', ')}`);
  }
  return result;
};
