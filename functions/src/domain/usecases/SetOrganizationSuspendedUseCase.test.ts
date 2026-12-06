import { describe, expect, it, vi } from 'vitest';
import { makeSetOrganizationSuspendedUseCase } from './SetOrganizationSuspendedUseCase';
import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { Tenant } from '../entities/Tenant';
import { DomainError } from '../errors/DomainError';

const setup = (role: string | null, changed = true) => {
  const tenants = {
    getById: vi.fn(async (id: string) => (id === 't1' ? ({ id: 't1', name: 'Escritório de testes', ownerId: 'dona' } as Tenant) : null)),
    setSuspended: vi.fn(async () => changed),
  } as unknown as Pick<ITenantRepository, 'getById' | 'setSuspended'>;
  const users = { getUserRole: vi.fn(async () => role) };
  const audit = { execute: vi.fn(async () => undefined) };
  return { useCase: makeSetOrganizationSuspendedUseCase({ tenants, users, audit }), tenants, audit };
};

const actor = (userId: string) => ({ userId, userName: userId, photoURL: '' });

const refusal = async (promise: Promise<unknown>): Promise<DomainError> => {
  try { await promise; } catch (error) { return error as DomainError; }
  throw new Error('esperava recusa');
};

describe('SetOrganizationSuspendedUseCase (#121)', () => {
  it('o SYSTEM suspende, e a suspensão entra na Auditoria do escritório', async () => {
    const { useCase, tenants, audit } = setup('SYSTEM');
    await expect(useCase.execute({ tenantId: 't1', suspended: true, actor: actor('sys') })).resolves.toEqual({ changed: true });
    expect(tenants.setSuspended).toHaveBeenCalledWith('t1', true, 'sys');
    expect(audit.execute).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 't1',
      severity: 'HIGH',
      title: '@core.tenant/organization.audit.suspended.title',
      textParams: { name: 'Escritório de testes' },
    }));
  });

  it('reativar é auditado como reativação', async () => {
    const { useCase, audit } = setup('SYSTEM');
    await useCase.execute({ tenantId: 't1', suspended: false, actor: actor('sys') });
    expect(audit.execute).toHaveBeenCalledWith(expect.objectContaining({ title: '@core.tenant/organization.audit.reactivated.title' }));
  });

  it('o escritório que já estava assim não grava nem audita', async () => {
    const { useCase, audit } = setup('SYSTEM', false);
    await expect(useCase.execute({ tenantId: 't1', suspended: true, actor: actor('sys') })).resolves.toEqual({ changed: false });
    expect(audit.execute).not.toHaveBeenCalled();
  });

  it('recusa quem não é SYSTEM — nem o dono suspende o próprio escritório', async () => {
    const { useCase, tenants } = setup('USER');
    const error = await refusal(useCase.execute({ tenantId: 't1', suspended: true, actor: actor('dona') }));
    expect(error.code).toBe('permission-denied');
    expect(tenants.setSuspended).not.toHaveBeenCalled();
  });

  it('recusa pedido malformado e escritório inexistente', async () => {
    const { useCase } = setup('SYSTEM');
    expect((await refusal(useCase.execute({ tenantId: 't1', suspended: 'sim', actor: actor('sys') }))).code).toBe('invalid-argument');
    expect((await refusal(useCase.execute({ tenantId: 'outro', suspended: true, actor: actor('sys') }))).code).toBe('not-found');
  });
});
