// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const parents = new Map<string, Record<string, unknown>>();
const getById = vi.fn(async (_tenantId: string, collection: string, id: string) => parents.get(`${collection}/${id}`) ?? null);
const screens = new Map<string, { lock?: unknown }>();

vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => ({ recordRepository: { getById } }) }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../stores/useScreenDefinitions', () => ({
  useScreenDefinitions: () => ({ getDefinition: (key: string) => screens.get(key) }),
}));
vi.mock('../i18n/useT', () => ({
  useT: () => (key: string) => key,
  useLabel: () => (value: string) => `label:${value}`,
}));

const { useParentRecordLock } = await import('./useParentRecordLock');

const LINES = { lock: { fromParent: true }, parentEntity: 'faturas', parentFieldKey: 'faturaId' };

beforeEach(() => {
  getById.mockClear();
  parents.clear();
  parents.set('faturas/aberta', { status: 'draft' });
  parents.set('faturas/lancada', { status: 'posted' });
  screens.clear();
  screens.set('faturas', { lock: { field: 'status', in: ['posted'] } });
});

describe('useParentRecordLock — o formulário do filho que segue o pai (#124)', () => {
  it('a tela sem `fromParent` não lê pai nenhum', () => {
    const { result } = renderHook(() => useParentRecordLock({ lock: { field: 'status', in: ['x'] } }, { faturaId: 'lancada' }));
    expect(result.current).toBeNull();
    expect(getById).not.toHaveBeenCalled();
  });

  it('com o pai lançado, fica somente leitura, sem Excluir nem Clonar, com o aviso do kernel', async () => {
    const { result } = renderHook(() => useParentRecordLock(LINES, { faturaId: 'lancada' }));
    await waitFor(() => expect(result.current?.isLocked).toBe(true));
    expect(result.current).toEqual({
      isLocked: true, canDelete: false, canClone: false, notice: 'record-lock.parent-locked',
    });
    expect(getById).toHaveBeenCalledWith('t1', 'faturas', 'lancada');
  });

  it('com o pai aberto, sem pai ou com o pai apagado, não trava', async () => {
    for (const record of [{ faturaId: 'aberta' }, {}, { faturaId: 'sumiu' }]) {
      const { result } = renderHook(() => useParentRecordLock(LINES, record));
      await waitFor(() => expect(result.current).not.toBeNull());
      expect(result.current?.isLocked).toBe(false);
    }
  });

  it('a frase declarada pelo filho vence a do kernel', async () => {
    const declared = { ...LINES, lock: { fromParent: true, message: '@com.acme/lines.posted' } };
    const { result } = renderHook(() => useParentRecordLock(declared, { faturaId: 'lancada' }));
    await waitFor(() => expect(result.current?.isLocked).toBe(true));
    expect(result.current?.notice).toBe('label:@com.acme/lines.posted');
  });

  it('o pai que segue o próprio pai não trava; `fields` malformado no filho trava sem ler o pai', async () => {
    screens.set('faturas', { lock: { fromParent: true } });
    const chained = renderHook(() => useParentRecordLock(LINES, { faturaId: 'lancada' }));
    await waitFor(() => expect(getById).toHaveBeenCalled());
    expect(chained.result.current?.isLocked).toBe(false);

    const broken = renderHook(() => useParentRecordLock({ ...LINES, lock: { fromParent: true, fields: 'obs' } }, null));
    expect(broken.result.current).toMatchObject({ isLocked: true, notice: 'record-lock.locked' });
  });
});
