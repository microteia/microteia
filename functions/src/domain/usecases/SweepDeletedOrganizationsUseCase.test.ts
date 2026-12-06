import { describe, expect, it, vi } from 'vitest';
import { makeSweepDeletedOrganizationsUseCase } from './SweepDeletedOrganizationsUseCase';
import { ORGANIZATION_DELETION_GRACE_MS } from '../schema/organizationStatus';

const NOW = 1_000_000_000;

describe('SweepDeletedOrganizationsUseCase (#121)', () => {
  it('só apaga o escritório marcado há mais que a espera — o carimbo ainda ausente também espera', async () => {
    const tenants = {
      listDeleting: vi.fn(async () => [
        { tenantId: 'velho', deletingAt: NOW - ORGANIZATION_DELETION_GRACE_MS },
        { tenantId: 'novo', deletingAt: NOW - ORGANIZATION_DELETION_GRACE_MS + 1 },
        { tenantId: 'sem-carimbo', deletingAt: null },
      ]),
    };
    const eraser = { erase: vi.fn(async () => undefined) };
    const useCase = makeSweepDeletedOrganizationsUseCase({ tenants, eraser, now: () => NOW });

    await expect(useCase.execute()).resolves.toEqual({ erased: ['velho'], waiting: 2 });
    expect(eraser.erase).toHaveBeenCalledTimes(1);
  });

  it('a falha de um escritório não segura os outros, e fica registrada', async () => {
    const tenants = {
      listDeleting: vi.fn(async () => [{ tenantId: 'a', deletingAt: 0 }, { tenantId: 'b', deletingAt: 0 }]),
    };
    const eraser = { erase: vi.fn(async (tenantId: string) => { if (tenantId === 'a') throw new Error('timeout'); }) };
    const log = vi.fn();
    const useCase = makeSweepDeletedOrganizationsUseCase({ tenants, eraser, now: () => NOW, log });

    await expect(useCase.execute()).resolves.toEqual({ erased: ['b'], waiting: 0 });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('a: timeout'));
  });
});
