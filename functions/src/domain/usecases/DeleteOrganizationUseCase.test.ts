import { describe, expect, it, vi } from 'vitest';
import { makeDeleteOrganizationUseCase } from './DeleteOrganizationUseCase';
import type { Tenant } from '../entities/Tenant';
import { DomainError } from '../errors/DomainError';

const TENANT = { id: 't1', name: 'Escritório de Teste', ownerId: 'dona', status: 'suspended' } as Tenant;

const setup = (role: string | null = 'SYSTEM') => {
  const tenants = {
    getById: vi.fn(async (id: string) => (id === 't1' ? TENANT : null)),
    markDeleting: vi.fn(async () => true),
  };
  const users = { getUserRole: vi.fn(async () => role) };
  return { useCase: makeDeleteOrganizationUseCase({ tenants, users }), tenants };
};

const refusal = async (promise: Promise<unknown>): Promise<DomainError> => {
  try { await promise; } catch (error) { return error as DomainError; }
  throw new Error('esperava recusa');
};

describe('DeleteOrganizationUseCase (#121)', () => {
  it('marca o escritório com o nome digitado — espaços nas pontas não contam', async () => {
    const { useCase, tenants } = setup();
    await expect(useCase.execute({ tenantId: 't1', confirmName: ' Escritório de Teste ', actorId: 'sys' }))
      .resolves.toEqual({ started: true });
    expect(tenants.markDeleting).toHaveBeenCalledWith('t1', 'sys');
  });

  it('recusa o nome que não confere, sem marcar', async () => {
    const { useCase, tenants } = setup();
    const error = await refusal(useCase.execute({ tenantId: 't1', confirmName: 'escritório de teste', actorId: 'sys' }));
    expect(error.message).toBe('@core.tenant/organization.delete.name-mismatch');
    expect(tenants.markDeleting).not.toHaveBeenCalled();
  });

  it('só o SYSTEM exclui', async () => {
    const { useCase, tenants } = setup('USER');
    const error = await refusal(useCase.execute({ tenantId: 't1', confirmName: 'Escritório de Teste', actorId: 'dona' }));
    expect(error.code).toBe('permission-denied');
    expect(tenants.markDeleting).not.toHaveBeenCalled();
  });

  it('recusa pedido incompleto e escritório inexistente', async () => {
    const { useCase } = setup();
    expect((await refusal(useCase.execute({ tenantId: 't1', confirmName: 7, actorId: 'sys' }))).code).toBe('invalid-argument');
    expect((await refusal(useCase.execute({ tenantId: 'outro', confirmName: 'x', actorId: 'sys' }))).code).toBe('not-found');
  });

  it('a recusa do repositório (escritório ativo) chega intacta', async () => {
    const { useCase, tenants } = setup();
    tenants.markDeleting.mockRejectedValueOnce(new DomainError('failed-precondition', '@core.tenant/organization.delete.not-suspended'));
    const error = await refusal(useCase.execute({ tenantId: 't1', confirmName: 'Escritório de Teste', actorId: 'sys' }));
    expect(error.message).toBe('@core.tenant/organization.delete.not-suspended');
  });
});
