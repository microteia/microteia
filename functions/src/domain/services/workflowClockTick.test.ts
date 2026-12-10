import { describe, expect, it } from 'vitest';
import {
  MAX_ROUNDS_PER_TICK,
  SWEEP_MIN_REMAINING_MS,
  TICK_BUDGET_MS,
  TICK_DEADLINE_MS,
  runClockTick,
} from './workflowClockTick';
import type { ClockTickDeps, ClockTickSweep } from './workflowClockTick';
import type { WorkflowClockRoundOptions, WorkflowClockRoundResult } from './workflowClock';

const idle: WorkflowClockRoundResult = { fired: 0, stale: 0, failed: 0, saturated: false };

const makeTick = (overrides: Partial<ClockTickDeps> = {}) => {
  const clock = { now: 1_000_000 };
  const order: string[] = [];
  const errors: string[] = [];
  const roundOptions: WorkflowClockRoundOptions[] = [];
  const sweep = (label: string, cost = 0, effect?: () => void): ClockTickSweep => ({
    label,
    run: async () => {
      order.push(label);
      clock.now += cost;
      effect?.();
      return null;
    },
  });
  const deps: ClockTickDeps = {
    now: () => clock.now,
    round: async (options) => {
      order.push('round');
      roundOptions.push(options);
      return idle;
    },
    sweeps: [sweep('http-dispatch'), sweep('approval-reminders')],
    logger: { log: () => undefined, error: (message) => { errors.push(message); } },
    ...overrides,
  };
  return { deps, clock, order, errors, roundOptions, sweep };
};

describe('runClockTick — a ordem de uma execução do relógio (#131)', () => {
  it('as voltas do relógio vêm ANTES das varreduras de carona, com o prazo das novas tentativas', async () => {
    const { deps, order, roundOptions, clock } = makeTick();
    const start = clock.now;
    const result = await runClockTick(deps);
    expect(order).toEqual(['round', 'http-dispatch', 'approval-reminders']);
    expect(roundOptions[0].deadline?.getTime()).toBe(start + TICK_BUDGET_MS);
    expect(result).toEqual({ rounds: 1, sweeps: ['http-dispatch', 'approval-reminders'], skipped: [] });
  });

  it('a volta cheia chama a seguinte, até o teto de voltas', async () => {
    const { deps, order } = makeTick({ sweeps: [] });
    deps.round = async () => {
      order.push('round');
      return { ...idle, fired: 100, saturated: true };
    };
    expect((await runClockTick(deps)).rounds).toBe(MAX_ROUNDS_PER_TICK);
  });

  it('a volta que estoura o orçamento não deixa começar outra', async () => {
    const { deps, clock } = makeTick({ sweeps: [] });
    deps.round = async () => {
      clock.now += TICK_BUDGET_MS;
      return { ...idle, saturated: true };
    };
    expect((await runClockTick(deps)).rounds).toBe(1);
  });

  it('a volta que lança não impede as varreduras', async () => {
    const { deps, order, errors } = makeTick();
    deps.round = async () => {
      throw new Error('collection group query unavailable');
    };
    const result = await runClockTick(deps);
    expect(order).toEqual(['http-dispatch', 'approval-reminders']);
    expect(result.sweeps).toEqual(['http-dispatch', 'approval-reminders']);
    expect(errors).toHaveLength(1);
    // A volta que falha inteira sai como sinal operacional, uma linha JSON só (#137).
    expect(JSON.parse(errors[0])).toMatchObject({
      microteiaSignal: 'workflow.clock.round-failed',
      severity: 'ERROR',
      rounds: 0,
      failure: 'collection group query unavailable',
    });
  });

  it('a varredura que lança não impede a seguinte', async () => {
    const { deps, order, sweep } = makeTick();
    deps.sweeps = [
      { label: 'broken', run: async () => { throw new Error('boom'); } },
      sweep('aggregate-claims'),
    ];
    const result = await runClockTick(deps);
    expect(order).toEqual(['round', 'aggregate-claims']);
    expect(result.sweeps).toEqual(['aggregate-claims']);
  });

  it('a varredura só começa se ainda sobra tempo até o prazo; a que não coube fica para a próxima passada', async () => {
    const { deps, clock, order, sweep } = makeTick();
    deps.round = async () => {
      clock.now += TICK_DEADLINE_MS - SWEEP_MIN_REMAINING_MS - 5_000;
      return idle;
    };
    deps.sweeps = [sweep('http-dispatch', 10_000), sweep('abandoned-runs'), sweep('history-purge')];
    const result = await runClockTick(deps);
    expect(order).toEqual(['http-dispatch']);
    expect(result.skipped).toEqual(['abandoned-runs', 'history-purge']);
  });

  it('a varredura recebe o prazo da execução, para cortar o próprio trabalho', async () => {
    const { deps, clock } = makeTick();
    const start = clock.now;
    let received = 0;
    deps.sweeps = [{ label: 'history-purge', run: async (deadline) => { received = deadline; return null; } }];
    await runClockTick(deps);
    expect(received).toBe(start + TICK_DEADLINE_MS);
  });
});
