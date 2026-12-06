import { describe, expect, it, vi } from 'vitest';
import { makeRemoveTenantMemberUseCase } from './RemoveTenantMemberUseCase';
import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { ITenantMemberRepository } from '../repositories/ITenantMemberRepository';
import type { IUserRepository } from '../repositories/IUserRepository';
import type { Tenant } from '../entities/Tenant';
import { DomainError } from '../errors/DomainError';

const setup = (granted: string[], role: string | null = 'USER') => {
  const tenants = {
    getById: vi.fn(async () => ({ id: 't1', ownerId: 'dona' } as Tenant)),
    removeMember: vi.fn(async () => undefined),
  } as unknown as ITenantRepository;
  const members = { getMemberPermissions: vi.fn(async () => granted) } as unknown as ITenantMemberRepository;
  const users = { getUserRole: vi.fn(async () => role) } as unknown as IUserRepository;
  return { useCase: makeRemoveTenantMemberUseCase(tenants, members, users), tenants };
};

const refusal = async (promise: Promise<unknown>): Promise<DomainError> => {
  try { await promise; } catch (error) { return error as DomainError; }
  throw new Error('esperava recusa');
};

describe('RemoveTenantMemberUseCase', () => {
  it('remove um membro comum com members.manage', async () => {
    const { useCase, tenants } = setup(['members.manage']);
    await useCase.execute('t1', 'bia', 'admin');
    expect(tenants.removeMember).toHaveBeenCalledWith('t1', 'bia', 'admin');
  });

  it('recusa remover o DONO no servidor, até para o SYSTEM — a saída é transferir a posse (#121)', async () => {
    const { useCase, tenants } = setup([], 'SYSTEM');
    const error = await refusal(useCase.execute('t1', 'dona', 'sys'));
    expect(error.code).toBe('failed-precondition');
    expect(error.message).toBe('@core.tenant/member.remove.owner');
    expect(tenants.removeMember).not.toHaveBeenCalled();
  });

  it('recusa quem não administra membros antes de olhar o escritório', async () => {
    const { useCase, tenants } = setup([]);
    const error = await refusal(useCase.execute('t1', 'bia', 'qualquer'));
    expect(error.code).toBe('permission-denied');
    expect(tenants.getById).not.toHaveBeenCalled();
  });
});
