import { describe, expect, it, vi } from 'vitest';
import { makeDeleteUserAccountUseCase } from './DeleteUserAccountUseCase';
import { DomainError } from '../errors/DomainError';

type Owned = { tenantId: string; name: string; deleting: boolean; suspended: boolean };

const setup = ({ role = 'SYSTEM', owned = [] as Owned[], tenantIds = ['t1'], disabled = false } = {}) => {
  const calls: string[] = [];
  const users = {
    getUserRole: vi.fn(async () => role),
    exists: vi.fn(async (id: string) => id !== 'fantasma'),
    getTenantIds: vi.fn(async () => tenantIds),
    isDisabled: vi.fn(async () => disabled),
  };
  const tenants = {
    listOwnedBy: vi.fn(async () => owned),
    markDeleting: vi.fn(async (tenantId: string) => { calls.push(`mark:${tenantId}`); return true; }),
    removeMember: vi.fn(async (tenantId: string) => { calls.push(`remove:${tenantId}`); }),
  };
  const transfer = { execute: vi.fn(async ({ tenantId }: { tenantId: unknown }) => { calls.push(`transfer:${String(tenantId)}`); return { previousOwnerId: 'ana' }; }) };
  const suspend = { execute: vi.fn(async ({ tenantId }: { tenantId: unknown }) => { calls.push(`suspend:${String(tenantId)}`); return { changed: true }; }) };
  const accounts = { setDisabled: vi.fn(async (_userId: string, value: boolean) => { calls.push(value ? 'disable' : 'enable'); }) };
  const eraser = {
    erasePersonalItems: vi.fn(async (tenantId: string) => { calls.push(`items:${tenantId}`); }),
    eraseAccount: vi.fn(async () => { calls.push('account'); }),
  };
  const useCase = makeDeleteUserAccountUseCase({ users, tenants, transfer, suspend, accounts, eraser });
  return { useCase, calls, tenants, eraser, transfer };
};

const actor = { userId: 'sys', userName: 'Sys', photoURL: '' };

const refusal = async (promise: Promise<unknown>): Promise<DomainError> => {
  try { await promise; } catch (error) { return error as DomainError; }
  throw new Error('esperava recusa');
};

describe('DeleteUserAccountUseCase (#121)', () => {
  it('a conta que não é dona de nada: desliga a entrada, apaga os itens, sai dos escritórios e some', async () => {
    const { useCase, calls } = setup({ tenantIds: ['t1', 't2'] });
    await expect(useCase.execute({ userId: 'ana', organizations: undefined, actor })).resolves.toEqual({ transferred: 0, deleted: 0 });
    expect(calls).toEqual(['disable', 'items:t1', 'remove:t1', 'items:t2', 'remove:t2', 'account']);
  });

  it('o dono único do próprio escritório de teste: conta e escritório numa ação só', async () => {
    const { useCase, calls } = setup({ owned: [{ tenantId: 't1', name: 'Ana', deleting: false, suspended: false }], tenantIds: ['t1'] });
    await expect(useCase.execute({ userId: 'ana', organizations: { t1: { delete: true } }, actor }))
      .resolves.toEqual({ transferred: 0, deleted: 1 });
    // O escritório que vai ser excluído não perde a participação nem os itens um a um: a varredura apaga tudo.
    expect(calls).toEqual(['disable', 'suspend:t1', 'mark:t1', 'account']);
  });

  it('transfere ANTES de excluir qualquer coisa, e o já suspenso não é suspenso de novo', async () => {
    const { useCase, calls } = setup({
      owned: [
        { tenantId: 't1', name: 'Real', deleting: false, suspended: false },
        { tenantId: 't2', name: 'Teste', deleting: false, suspended: true },
      ],
      tenantIds: ['t1', 't2'],
    });
    await useCase.execute({ userId: 'ana', organizations: { t1: { transferTo: 'bia' }, t2: { delete: true } }, actor });
    expect(calls).toEqual(['disable', 'transfer:t1', 'mark:t2', 'items:t1', 'remove:t1', 'account']);
  });

  it('recusa enquanto um escritório da conta ficar sem destino, nomeando-o, e não toca em nada', async () => {
    const { useCase, calls } = setup({
      owned: [
        { tenantId: 't1', name: 'Real', deleting: false, suspended: false },
        { tenantId: 't2', name: 'Outro', deleting: false, suspended: false },
      ],
    });
    const error = await refusal(useCase.execute({ userId: 'ana', organizations: { t1: { transferTo: 'ana' } }, actor }));
    expect(error.message).toBe('@core.tenant/account.delete.unresolved');
    expect(error.params).toEqual({ organizations: 'Real, Outro' });
    expect(calls).toEqual([]);
  });

  it('o escritório já em exclusão não pede destino', async () => {
    const { useCase } = setup({ owned: [{ tenantId: 't9', name: 'Indo', deleting: true, suspended: true }], tenantIds: [] });
    await expect(useCase.execute({ userId: 'ana', organizations: {}, actor })).resolves.toEqual({ transferred: 0, deleted: 0 });
  });

  it('a transferência recusada para tudo com a conta ainda inteira, e religa a entrada', async () => {
    const { useCase, calls, transfer } = setup({ owned: [{ tenantId: 't1', name: 'Real', deleting: false, suspended: false }] });
    transfer.execute.mockRejectedValueOnce(new DomainError('failed-precondition', '@core.tenant/member.transfer.not-member'));
    const error = await refusal(useCase.execute({ userId: 'ana', organizations: { t1: { transferTo: 'zé' } }, actor }));
    expect(error.message).toBe('@core.tenant/member.transfer.not-member');
    expect(calls).toEqual(['disable', 'enable']);
  });

  it('a recusa não religa a entrada de uma conta que já estava desativada', async () => {
    const { useCase, calls, transfer } = setup({ owned: [{ tenantId: 't1', name: 'Real', deleting: false, suspended: false }], disabled: true });
    transfer.execute.mockRejectedValueOnce(new DomainError('failed-precondition', '@core.tenant/member.transfer.not-member'));
    await refusal(useCase.execute({ userId: 'ana', organizations: { t1: { transferTo: 'zé' } }, actor }));
    expect(calls).toEqual(['disable']);
  });

  it('só o SYSTEM, nunca a própria conta, e a conta tem de existir', async () => {
    expect((await refusal(setup({ role: 'USER' }).useCase.execute({ userId: 'ana', organizations: {}, actor }))).code).toBe('permission-denied');
    const self = await refusal(setup().useCase.execute({ userId: 'sys', organizations: {}, actor }));
    expect(self.message).toBe('@core.tenant/account.delete.self');
    expect((await refusal(setup().useCase.execute({ userId: 'fantasma', organizations: {}, actor }))).code).toBe('not-found');
    expect((await refusal(setup().useCase.execute({ userId: 'ana', organizations: 'tudo', actor }))).code).toBe('invalid-argument');
  });
});
