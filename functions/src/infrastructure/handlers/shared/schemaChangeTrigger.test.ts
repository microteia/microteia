import { describe, expect, it, vi } from 'vitest';
import { SCHEMA_CHANGE_MAX_EVENT_AGE_MS, runSchemaChangeReconciler } from './schemaChangeTrigger';
import { reconcileVisibilityRootsOnScreenChange } from '../visibilityRoots';
import { reconcileRecordSearchOnScreenChange } from '../recordSearch';
import { reconcileAggregatesOnScreenChange } from '../aggregateBackfill';
import { reconcileRollupsOnScreenChange } from '../rollups';
import { reconcileRecordKeysOnScreenChange } from '../recordKeyAdoption';
import { materializePermissionsOnExtensionChange, materializePermissionsOnScreenChange } from '../materializeMemberPermissions';

interface Endpoint {
  concurrency?: unknown;
  eventTrigger?: { retry?: unknown };
}

const endpointOf = (handler: unknown): Endpoint => (handler as { __endpoint: Endpoint }).__endpoint;

/**
 * Uma atualização de três pacotes gravou várias telas de uma vez, e cada conferência caiu com a sua
 * cópia do escritório numa instância de 256 MiB; sem reentrega, a tela ficou errada até a reinstalação
 * (#106). Reproduzido no microteia-dev: 12 telas numa rajada derrubavam as 12 execuções de cada uma.
 */
describe('as conferências que releem o escritório a cada mudança de declaração', () => {
  const reconcilers = {
    reconcileVisibilityRootsOnScreenChange,
    reconcileRecordSearchOnScreenChange,
    reconcileAggregatesOnScreenChange,
    reconcileRollupsOnScreenChange,
    reconcileRecordKeysOnScreenChange,
    materializePermissionsOnScreenChange,
    materializePermissionsOnExtensionChange,
  };

  it.each(Object.entries(reconcilers))('%s roda uma por instância e é reentregue', (_name, handler) => {
    const endpoint = endpointOf(handler);
    expect(endpoint.concurrency).toBe(1);
    expect(endpoint.eventTrigger?.retry).toBe(true);
  });
});

describe('runSchemaChangeReconciler', () => {
  const at = '2026-12-03T12:00:00.000Z';
  const base = new Date(at).getTime();

  it('relança a falha, que é o que pede a reentrega', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(runSchemaChangeReconciler('x', 't1', at, () => Promise.reject(new Error('caiu')), () => base + 1000))
      .rejects.toThrow('caiu');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('descarta o evento que passou do teto de reentrega, sem conferir', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const reconcile = vi.fn(() => Promise.resolve());
    await runSchemaChangeReconciler('x', 't1', at, reconcile, () => base + SCHEMA_CHANGE_MAX_EVENT_AGE_MS + 1);
    expect(reconcile).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('confere o evento dentro do teto', async () => {
    const reconcile = vi.fn(() => Promise.resolve(3));
    await runSchemaChangeReconciler('x', 't1', at, reconcile, () => base + 1000);
    expect(reconcile).toHaveBeenCalledOnce();
  });
});
