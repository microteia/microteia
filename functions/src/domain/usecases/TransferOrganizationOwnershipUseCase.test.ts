import { describe, expect, it, vi } from 'vitest';
import { makeTransferOrganizationOwnershipUseCase } from './TransferOrganizationOwnershipUseCase';
import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { Tenant } from '../entities/Tenant';
import { DomainError } from '../errors/DomainError';

const TENANT = { id: 't1', name: 'Escritório', ownerId: 'dona' } as Tenant;

const setup = (role: string | null = 'USER') => {
  const tenants = {
    getById: vi.fn(async (id: string) => (id === 't1' ? TENANT : null)),
    transferOwnership: vi.fn(async () => ({ previousOwnerId: 'dona' })),
  } as unknown as Pick<ITenantRepository, 'getById' | 'transferOwnership'>;
  const names: Record<string, string> = { dona: 'Ana', bia: 'Bia' };
  const members = { getMember: vi.fn(async (_t: string, id: string) => (names[id] ? { role: null, displayName: names[id] } : null)) };
  const users = { getUserRole: vi.fn(async () => role) };
  const audit = { execute: vi.fn(async () => undefined) };
  const useCase = makeTransferOrganizationOwnershipUseCase({ tenants, members, users, audit });
  return { useCase, tenants, audit };
};

const actor = (userId: string) => ({ userId, userName: userId, photoURL: '' });

const refusal = async (promise: Promise<unknown>): Promise<DomainError> => {
  try { await promise; } catch (error) { return error as DomainError; }
  throw new Error('esperava recusa');
};

describe('TransferOrganizationOwnershipUseCase (#121)', () => {
  it('o dono passa o escritório a um membro, e a troca entra na Auditoria com os dois nomes', async () => {
    const { useCase, tenants, audit } = setup();

    await expect(useCase.execute({ tenantId: 't1', newOwnerId: 'bia', actor: actor('dona') }))
      .resolves.toEqual({ previousOwnerId: 'dona' });

    expect(tenants.transferOwnership).toHaveBeenCalledWith('t1', 'bia');
    expect(audit.execute).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 't1',
      userId: 'dona',
      action: 'UPDATE',
      severity: 'HIGH',
      entity: 'Tenant',
      textParams: { previous: 'Ana', next: 'Bia' },
    }));
  });

  it('o administrador global transfere sem ser o dono', async () => {
    const { useCase, tenants } = setup('SYSTEM');
    await useCase.execute({ tenantId: 't1', newOwnerId: 'bia', actor: actor('sys') });
    expect(tenants.transferOwnership).toHaveBeenCalledWith('t1', 'bia');
  });

  it('recusa quem não é dono nem SYSTEM — administrar membros não basta', async () => {
    const { useCase, tenants, audit } = setup('USER');
    const error = await refusal(useCase.execute({ tenantId: 't1', newOwnerId: 'bia', actor: actor('admin') }));
    expect(error.code).toBe('permission-denied');
    expect(error.message).toBe('@core.tenant/member.transfer.owner-only');
    expect(tenants.transferOwnership).not.toHaveBeenCalled();
    expect(audit.execute).not.toHaveBeenCalled();
  });

  it('recusa pedido incompleto e escritório inexistente', async () => {
    const { useCase } = setup('SYSTEM');
    expect((await refusal(useCase.execute({ tenantId: 't1', newOwnerId: '', actor: actor('sys') }))).code).toBe('invalid-argument');
    expect((await refusal(useCase.execute({ tenantId: 'outro', newOwnerId: 'bia', actor: actor('sys') }))).code).toBe('not-found');
  });

  it('a recusa do repositório (não é membro, já é o dono) chega intacta e não audita', async () => {
    const { useCase, tenants, audit } = setup();
    vi.mocked(tenants.transferOwnership).mockRejectedValueOnce(new DomainError('failed-precondition', '@core.tenant/member.transfer.not-member'));
    const error = await refusal(useCase.execute({ tenantId: 't1', newOwnerId: 'zé', actor: actor('dona') }));
    expect(error.message).toBe('@core.tenant/member.transfer.not-member');
    expect(audit.execute).not.toHaveBeenCalled();
  });
});
