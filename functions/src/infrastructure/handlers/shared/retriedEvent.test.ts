import { describe, expect, it, vi } from 'vitest';
import { LATE_DELIVERY_MS, RETRIED_EVENT_MAX_AGE_MS, eventOutputId, isLateDelivery, runRetriedEvent } from './retriedEvent';
import * as kernelFunctions from '../../../index';

// O índice das functions lê o projeto ao carregar; um nome de demonstração basta para ler os exports.
vi.hoisted(() => {
  process.env.GCLOUD_PROJECT ??= 'demo-microteia';
});

interface Endpoint {
  eventTrigger?: { retry?: unknown };
  scheduleTrigger?: unknown;
}

const endpointOf = (handler: unknown): Endpoint | undefined =>
  (handler as { __endpoint?: Endpoint } | undefined)?.__endpoint;

/**
 * As functions de evento que NÃO são reentregues, cada uma com o porquê (#109). Um evento que falha numa
 * function sem `retry` some, e o efeito dele nunca acontece — a auditoria daquela gravação, a automação
 * daquele registro. Function nova entra reentregue (e idempotente, ver `retriedEvent.ts`) ou entra aqui,
 * com a razão por escrito.
 */
const NOT_RETRIED: Record<string, string> = {
  onWorkflowEventCreated: 'runs the automation: a redelivery could repeat steps with side effects outside Firebase; needs its own analysis (#109)',
  onHttpDispatchWritten: 'calls an external endpoint: a redelivery could repeat the request; needs an idempotency key (#109)',
  installDefaultExtensions: 'the step locks, installs and records the outcome; a crash is resumed by the lock timeout and the sign-in gate, and a blind redelivery would install in parallel',
  versionWorkflowDefinition: 'a redelivery after a partial success would number a second version of the same content (#109)',
  versionScript: 'a redelivery after a partial success would number a second version of the same content (#109)',
  materializePermissionsOnPlanChange: 'loops over every office on the plan; a member whose plan fingerprint diverges asks for the rebuild from the browser (syncTenantPermissions)',
  onUserCreated: 'first-generation auth trigger, not analyzed yet (#109)',
  runWorkflowClock: 'scheduled: the next tick finds the entries still due',
  pollMailboxes: 'scheduled: the next tick fetches what was not read',
  exportAuditArchive: 'scheduled: the next tick exports the days still pending',
};

const eventFunctions = Object.entries(kernelFunctions as Record<string, unknown>)
  .map(([name, handler]) => ({ name, endpoint: endpointOf(handler) }))
  .filter((entry) => entry.endpoint?.eventTrigger !== undefined || entry.endpoint?.scheduleTrigger !== undefined);

describe('toda function de evento do kernel é reentregue, ou diz por que não (#109)', () => {
  it('encontra as functions de evento pelos exports', () => {
    expect(eventFunctions.length).toBeGreaterThan(40);
  });

  it.each(eventFunctions.map((entry) => [entry.name, entry.endpoint] as const))('%s', (name, endpoint) => {
    const retried = endpoint?.eventTrigger?.retry === true;
    if (name in NOT_RETRIED) {
      expect(retried, `${name} is retried now: remove it from NOT_RETRIED`).toBe(false);
    } else {
      expect(retried, `${name} is not retried: declare retry (idempotent) or justify it in NOT_RETRIED`).toBe(true);
    }
  });

  it('a lista de exceções só nomeia functions que existem', () => {
    const names = new Set(eventFunctions.map((entry) => entry.name));
    expect(Object.keys(NOT_RETRIED).filter((name) => !names.has(name))).toEqual([]);
  });
});

describe('runRetriedEvent', () => {
  const at = '2026-12-03T12:00:00.000Z';
  const base = new Date(at).getTime();

  it('relança a falha dentro do teto', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(runRetriedEvent('x', 's', at, () => Promise.reject(new Error('caiu')), { now: () => base + 1000 }))
      .rejects.toThrow('caiu');
    error.mockRestore();
  });

  it('passado o teto, descarta sem rodar e avisa quem precisa registrar a perda', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = vi.fn(() => Promise.resolve());
    const onGiveUp = vi.fn(() => Promise.resolve());
    await runRetriedEvent('x', 's', at, run, { now: () => base + RETRIED_EVENT_MAX_AGE_MS + 1, onGiveUp });
    expect(run).not.toHaveBeenCalled();
    expect(onGiveUp).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('o que torna a reentrega segura', () => {
  it('o id da saída é o mesmo a cada entrega do evento, e separa dois gatilhos da mesma gravação', () => {
    expect(eventOutputId('audit', 'e1')).toBe(eventOutputId('audit', 'e1'));
    expect(eventOutputId('audit', 'e1')).not.toBe(eventOutputId('entity', 'e1'));
  });

  it('a entrega atrasada é a que relê o documento atual', () => {
    const at = '2026-12-03T12:00:00.000Z';
    const base = new Date(at).getTime();
    expect(isLateDelivery(at, () => base + 1000)).toBe(false);
    expect(isLateDelivery(at, () => base + LATE_DELIVERY_MS + 1)).toBe(true);
  });
});
