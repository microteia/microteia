import { describe, expect, it, vi } from 'vitest';
import { makeSetUserDisabledUseCase } from './SetUserDisabledUseCase';
import { DomainError } from '../errors/DomainError';

const setup = (role: string | null = 'SYSTEM', stored: { changed: boolean; tenantIds: string[] } | null = { changed: true, tenantIds: ['t1', 't2'] }) => {
  const users = {
    getUserRole: vi.fn(async () => role),
    setDisabled: vi.fn(async () => stored),
  };
  const members = { setAccountDisabled: vi.fn(async () => undefined) };
  const accounts = { setDisabled: vi.fn(async () => undefined) };
  return { useCase: makeSetUserDisabledUseCase({ users, members, accounts }), users, members, accounts };
};

const refusal = async (promise: Promise<unknown>): Promise<DomainError> => {
  try { await promise; } catch (error) { return error as DomainError; }
  throw new Error('esperava recusa');
};

describe('SetUserDisabledUseCase (#121)', () => {
  it('desativa a conta, marca os escritórios dela e desliga a entrada', async () => {
    const { useCase, users, members, accounts } = setup();
    await expect(useCase.execute({ userId: 'ana', disabled: true, actorId: 'sys' })).resolves.toEqual({ changed: true });
    expect(users.setDisabled).toHaveBeenCalledWith('ana', true, 'sys');
    expect(members.setAccountDisabled).toHaveBeenCalledWith(['t1', 't2'], 'ana', true);
    expect(accounts.setDisabled).toHaveBeenCalledWith('ana', true);
  });

  it('repetir o pedido completa os passos mesmo com a conta já no estado — retomada de uma queda no meio', async () => {
    const { useCase, members, accounts } = setup('SYSTEM', { changed: false, tenantIds: ['t1'] });
    await expect(useCase.execute({ userId: 'ana', disabled: false, actorId: 'sys' })).resolves.toEqual({ changed: false });
    expect(members.setAccountDisabled).toHaveBeenCalledWith(['t1'], 'ana', false);
    expect(accounts.setDisabled).toHaveBeenCalledWith('ana', false);
  });

  it('só o SYSTEM desativa', async () => {
    const { useCase, users } = setup('USER');
    const error = await refusal(useCase.execute({ userId: 'ana', disabled: true, actorId: 'bia' }));
    expect(error.code).toBe('permission-denied');
    expect(users.setDisabled).not.toHaveBeenCalled();
  });

  it('ninguém desativa a própria conta — é o que mantém um SYSTEM ativo', async () => {
    const { useCase, users } = setup();
    const error = await refusal(useCase.execute({ userId: 'sys', disabled: true, actorId: 'sys' }));
    expect(error.code).toBe('failed-precondition');
    expect(error.message).toBe('@core.tenant/account.disable.self');
    expect(users.setDisabled).not.toHaveBeenCalled();
  });

  it('recusa pedido incompleto e conta inexistente, sem tocar membros nem a entrada', async () => {
    const { useCase } = setup();
    expect((await refusal(useCase.execute({ userId: 'ana', disabled: 'sim', actorId: 'sys' }))).code).toBe('invalid-argument');
    const missing = setup('SYSTEM', null);
    expect((await refusal(missing.useCase.execute({ userId: 'zé', disabled: true, actorId: 'sys' }))).code).toBe('not-found');
    expect(missing.members.setAccountDisabled).not.toHaveBeenCalled();
    expect(missing.accounts.setDisabled).not.toHaveBeenCalled();
  });
});
