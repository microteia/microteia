// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { EntityRecord } from '../domain/entities';
import type { RecordQuerySpec } from '../domain/services/recordListQuery';

interface Subscription {
  collection: string;
  limit: number | undefined;
  visibleTo?: unknown;
  deliver: (records: EntityRecord[]) => void;
  active: boolean;
}

const subscriptions: Subscription[] = [];

const repository = {
  subscribe: vi.fn((
    _tenantId: string,
    collection: string,
    onUpdate: (records: EntityRecord[]) => void,
    _onError: unknown,
    visibleTo: unknown,
    limit?: number,
  ) => {
    const subscription: Subscription = { collection, limit, visibleTo, deliver: onUpdate, active: true };
    subscriptions.push(subscription);
    return () => { subscription.active = false; };
  }),
  subscribeQuery: vi.fn((_tenantId: string, spec: RecordQuerySpec, onUpdate: (records: EntityRecord[]) => void) => {
    const subscription: Subscription = { collection: `query:${spec.collection}`, limit: spec.limit, deliver: onUpdate, active: true };
    subscriptions.push(subscription);
    return () => { subscription.active = false; };
  }),
};

vi.mock('./useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1', ownerId: 'u1' }, members: [] }) }));
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', photoURL: null }, userRole: 'USER', effectiveName: 'Fulano' }) }));
const screens: { list: Record<string, unknown>[] } = { list: [] };
vi.mock('./useScreenDefinitions', () => ({ useScreenDefinitions: () => ({ definitions: screens.list, dynamicScreens: screens.list }) }));
vi.mock('../infrastructure/di/useDI', () => ({
  useDI: () => ({ recordRepository: repository, recordNoteRepository: {}, recordDocumentRepository: {} }),
}));

const { RecordStoreProvider } = await import('./RecordStore');
const { useRecords } = await import('./useRecords');
const { recordQueryKey } = await import('./useRecordQuery');
const { WorkingContainerContext } = await import('./useWorkingContainer');

const wrapper = ({ children }: { children: React.ReactNode }) => <RecordStoreProvider>{children}</RecordStoreProvider>;
const live = (collection: string) => subscriptions.filter((subscription) => subscription.collection === collection && subscription.active);

beforeEach(() => {
  vi.useFakeTimers();
  screens.list = [];
  subscriptions.length = 0;
  repository.subscribe.mockClear();
  repository.subscribeQuery.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RecordStore — a coleção é assinada enquanto alguém a pede', () => {
  it('sem pedido nenhum, nada é lido', () => {
    renderHook(() => useRecords(), { wrapper });
    expect(repository.subscribe).not.toHaveBeenCalled();
  });

  it('dois pedidos da mesma coleção são uma assinatura só, com a maior janela', () => {
    const { result } = renderHook(() => useRecords(), { wrapper });
    act(() => { result.current.demand(['cases'], 50); });
    act(() => { result.current.demand(['cases'], 500); });

    expect(live('cases')).toHaveLength(1);
    expect(live('cases')[0].limit).toBe(500);
  });

  it('a coleção só aparece carregada depois que a assinatura responde', () => {
    const { result } = renderHook(() => useRecords(), { wrapper });
    act(() => { result.current.demand(['cases'], 500); });
    expect(result.current.loadedCollections.has('cases')).toBe(false);
    expect(result.current.isLoading).toBe(true);

    act(() => live('cases')[0].deliver([{ id: 'c1', collection: 'cases' } as EntityRecord]));
    expect(result.current.loadedCollections.has('cases')).toBe(true);
    expect(result.current.recordsByCollection.cases.map((record) => record.id)).toEqual(['c1']);
  });

  it('soltar espera a carência: trocar de aba e voltar não reassina', () => {
    const { result } = renderHook(() => useRecords(), { wrapper });
    let release = () => undefined as void;
    act(() => { release = result.current.demand(['cases'], 500); });
    act(() => live('cases')[0].deliver([]));

    act(() => release());
    act(() => { vi.advanceTimersByTime(30_000); });
    act(() => { result.current.demand(['cases'], 500); });
    expect(repository.subscribe).toHaveBeenCalledTimes(1);
  });

  it('depois da carência, sem ninguém pedindo, a assinatura é desfeita e a coleção sai da memória', () => {
    const { result } = renderHook(() => useRecords(), { wrapper });
    let release = () => undefined as void;
    act(() => { release = result.current.demand(['cases'], 500); });
    act(() => live('cases')[0].deliver([{ id: 'c1', collection: 'cases' } as EntityRecord]));

    act(() => release());
    act(() => { vi.advanceTimersByTime(61_000); });

    expect(live('cases')).toHaveLength(0);
    expect(result.current.recordsByCollection.cases).toBeUndefined();
  });
});

describe('RecordStore — as consultas da listagem', () => {
  const spec = (limit: number): RecordQuerySpec => ({
    collection: 'cases', limit, anyOf: [], allOf: [], range: null, orderBy: { field: 'createdAt', dir: 'desc' },
  });

  it('carregar mais reassina a MESMA consulta com o tamanho maior, e o que estava na tela fica até a resposta', () => {
    const { result } = renderHook(() => useRecords(), { wrapper });
    act(() => { result.current.watchQuery(spec(50)); });
    act(() => live('query:cases')[0].deliver([{ id: 'c1', collection: 'cases' } as EntityRecord]));

    act(() => { result.current.watchQuery(spec(100)); });

    const key = recordQueryKey(spec(50));
    expect(live('query:cases')).toHaveLength(1);
    expect(live('query:cases')[0].limit).toBe(100);
    expect(result.current.queryResults[key].map((record) => record.id)).toEqual(['c1']);
    expect(repository.subscribe).not.toHaveBeenCalled();
  });

  it('o que a consulta trouxe passa a ser conhecido — o cartão e o seletor o nomeiam', () => {
    const { result } = renderHook(() => useRecords(), { wrapper });
    act(() => { result.current.watchQuery(spec(50)); });
    act(() => live('query:cases')[0].deliver([{ id: 'c9', collection: 'cases' } as EntityRecord]));
    expect(result.current.knownRecordsByCollection.cases?.map((record) => record.id)).toEqual(['c9']);
  });
});

describe('RecordStore — a raiz de um registro de outro container (#75)', () => {
  const containerWrapper = ({ children }: { children: React.ReactNode }) => (
    <WorkingContainerContext.Provider value={{ collection: 'empresas', selectedId: 'E1', select: () => undefined }}>
      <RecordStoreProvider>{children}</RecordStoreProvider>
    </WorkingContainerContext.Provider>
  );
  const windowSpec: RecordQuerySpec = { collection: 'lancamentos', limit: 500, anyOf: [], allOf: [], range: null, orderBy: null };
  const E2 = { collection: 'empresas', id: 'E2' };

  beforeEach(() => {
    screens.list = [
      { id: 'empresas', fields: [], memberVisibility: { userFields: ['responsavel'], container: true } },
      { id: 'lancamentos', fields: [], memberVisibility: { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' } },
    ];
  });

  it('a janela pedida para a raiz E2 é uma assinatura à parte, e o que chega é conhecido sem entrar na lista', () => {
    const { result } = renderHook(() => useRecords(), { wrapper: containerWrapper });
    act(() => { result.current.demand(['lancamentos'], 500); });
    expect(live('lancamentos').map((subscription) => subscription.visibleTo))
      .toEqual([{ uid: 'u1', roots: ['E1'], rootCollection: 'empresas' }]);

    act(() => { result.current.watchQuery(windowSpec, { root: E2, narrowedOnly: true }); });
    expect(live('lancamentos').map((subscription) => subscription.visibleTo)).toEqual([
      { uid: 'u1', roots: ['E1'], rootCollection: 'empresas' },
      { uid: 'u1', roots: ['E2'], rootCollection: 'empresas' },
    ]);

    act(() => live('lancamentos')[0].deliver([{ id: 'a1', collection: 'lancamentos' } as EntityRecord]));
    act(() => live('lancamentos')[1].deliver([{ id: 'b1', collection: 'lancamentos' } as EntityRecord]));
    expect(result.current.recordsByCollection.lancamentos.map((record) => record.id)).toEqual(['a1']);
    expect(result.current.knownRecordsByCollection.lancamentos.map((record) => record.id)).toEqual(['a1', 'b1']);
  });

  it('pedir a raiz que o container de trabalho já alcança não lê nada a mais', () => {
    const { result } = renderHook(() => useRecords(), { wrapper: containerWrapper });
    act(() => { result.current.watchQuery(windowSpec, { root: { collection: 'empresas', id: 'E1' }, narrowedOnly: true }); });
    expect(live('lancamentos')).toHaveLength(0);
    expect(live('query:lancamentos')).toHaveLength(0);
  });

  it('a consulta da aba de filhos alcança a raiz pedida no lugar do container de trabalho', () => {
    const { result } = renderHook(() => useRecords(), { wrapper: containerWrapper });
    const children: RecordQuerySpec = { ...windowSpec, anyOf: [{ field: 'empresa', op: '==', value: 'E2' }] };
    act(() => { result.current.watchQuery(children, { root: E2 }); });
    expect(live('lancamentos').map((subscription) => subscription.visibleTo))
      .toEqual([{ uid: 'u1', roots: ['E2'], rootCollection: 'empresas' }]);
  });
});
