import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * O caminho de gravação do FRONT com trava por estado declarada (#124): a recusa chega ANTES da rede,
 * com a frase da tela, e nada é escrito. A regra de verdade tem o próprio teste, contra o emulador
 * (`rules-tests/recordLock.test.ts`).
 */

const store = new Map<string, Record<string, unknown>>();
const writes: string[] = [];

vi.mock('../../infrastructure/firebase/config', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: (parent: { path: string }, id?: string) => ({ path: `${parent.path}/${id ?? 'auto'}`, id: id ?? 'auto' }),
  getDoc: async (ref: { path: string }) => ({
    exists: () => store.has(ref.path),
    data: () => store.get(ref.path),
    id: ref.path.split('/').pop(),
  }),
  getDocs: async () => ({ empty: true, docs: [] }),
  addDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    writes.push('create');
    store.set(`${ref.path}/x`, data);
    return { path: `${ref.path}/x`, id: 'x' };
  },
  setDoc: async () => {},
  updateDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    writes.push(`update ${ref.path}`);
    store.set(ref.path, { ...(store.get(ref.path) ?? {}), ...data });
  },
  deleteDoc: async (ref: { path: string }) => { writes.push(`delete ${ref.path}`); store.delete(ref.path); },
  writeBatch: () => ({ set() {}, update() {}, delete() {}, commit: async () => {} }),
  serverTimestamp: () => 'SERVER_TIME',
  onSnapshot: () => () => {},
  query: (...args: unknown[]) => args,
  orderBy: () => 'orderBy',
  limit: () => 'limit',
  Timestamp: class { static now() { return 'NOW'; } },
}));
vi.mock('../utils/stampDeletionActor', () => ({
  stampDeletionActor: vi.fn(async (ref: { path: string }) => { writes.push(`stamp ${ref.path}`); }),
}));

const { FirebaseRecordRepository } = await import('./FirebaseRecordRepository');
const { setRecordRulesScreens, RecordLockedError } = await import('../utils/recordRulesGate');

const repo = new FirebaseRecordRepository();
const TENANT = 't1';
const RECORD = (id: string) => `tenants/${TENANT}/faturas/${id}`;
const actor = { uid: 'u1', name: 'U', photoURL: '' };

beforeEach(() => {
  store.clear();
  writes.length = 0;
  setRecordRulesScreens([{
    id: 'faturas',
    titleSingular: 'Fatura',
    titleFieldKey: 'numero',
    fields: [
      { key: 'numero', label: 'numero', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'status', label: 'status', type: 'text', required: false, order: 1, origin: 'plugin' },
      { key: 'nota', label: 'nota', type: 'text', required: false, order: 2, origin: 'plugin' },
    ],
    lock: { field: 'status', in: ['posted'], fields: ['nota'], delete: true, message: '@com.acme/lock.posted' },
  }]);
});

describe('trava por estado no repositório do front', () => {
  it('fora do estado, altera — inclusive levando o registro para ele', async () => {
    store.set(RECORD('r1'), { numero: '1', status: 'draft' });
    await repo.update(TENANT, 'faturas', 'r1', { numero: '2', status: 'posted' } as never);
    expect(store.get(RECORD('r1'))?.status).toBe('posted');
  });

  it('no estado travado, recusa com a frase da tela e não escreve nada', async () => {
    store.set(RECORD('r1'), { numero: '1', status: 'posted' });
    const attempt = repo.update(TENANT, 'faturas', 'r1', { numero: '2', status: 'posted' } as never);
    await expect(attempt).rejects.toBeInstanceOf(RecordLockedError);
    await expect(attempt).rejects.toMatchObject({ message: '@com.acme/lock.posted' });
    expect(writes).toEqual([]);
  });

  it('o formulário que reenvia tudo igual e muda só o campo liberado passa', async () => {
    store.set(RECORD('r1'), { numero: '1', status: 'posted', nota: '' });
    await repo.update(TENANT, 'faturas', 'r1', { numero: '1', status: 'posted', nota: 'pago' } as never);
    expect(store.get(RECORD('r1'))?.nota).toBe('pago');
  });

  it('com `delete: true`, recusa excluir o registro travado antes do carimbo de exclusão', async () => {
    store.set(RECORD('r1'), { numero: '1', status: 'posted' });
    await expect(repo.delete(TENANT, 'faturas', 'r1', actor)).rejects.toBeInstanceOf(RecordLockedError);
    expect(writes).toEqual([]);
  });

  it('fora do estado, exclui', async () => {
    store.set(RECORD('r1'), { numero: '1', status: 'draft' });
    await repo.delete(TENANT, 'faturas', 'r1', actor);
    expect(writes).toEqual([`stamp ${RECORD('r1')}`, `delete ${RECORD('r1')}`]);
  });
});

describe('entrada no estado travado (`enteredBy`) pelo repositório do front', () => {
  beforeEach(() => {
    setRecordRulesScreens([{
      id: 'faturas',
      titleSingular: 'Fatura',
      titleFieldKey: 'numero',
      fields: [
        { key: 'numero', label: 'numero', type: 'text', required: false, order: 0, origin: 'plugin' },
        { key: 'status', label: 'status', type: 'text', required: false, order: 1, origin: 'plugin' },
      ],
      lock: { field: 'status', in: ['posted'], enteredBy: ['com.acme/wf-post'] },
    }]);
  });

  it('não cria o registro já lançado — nem pelo Clonar de um lançado', async () => {
    await expect(repo.create(TENANT, 'faturas', { numero: '1', status: 'posted' } as never))
      .rejects.toMatchObject({ message: '@core.records/record-lock.entry-refused' });
    expect(writes).toEqual([]);
  });

  it('cria fora do estado travado', async () => {
    await repo.create(TENANT, 'faturas', { numero: '1', status: 'draft' } as never);
    expect(writes).toEqual(['create']);
  });

  it('não leva o registro até o estado travado: é a automação que lança', async () => {
    store.set(RECORD('r1'), { numero: '1', status: 'draft' });
    await expect(repo.update(TENANT, 'faturas', 'r1', { numero: '1', status: 'posted' } as never))
      .rejects.toBeInstanceOf(RecordLockedError);
    expect(writes).toEqual([]);
  });
});

describe('trava herdada do pai (`fromParent`) pelo repositório do front', () => {
  const LINE = (id: string) => `tenants/${TENANT}/linhas/${id}`;

  beforeEach(() => {
    setRecordRulesScreens([
      {
        id: 'faturas',
        titleSingular: 'Fatura',
        titleFieldKey: 'numero',
        fields: [
          { key: 'numero', label: 'numero', type: 'text', required: false, order: 0, origin: 'plugin' },
          { key: 'status', label: 'status', type: 'text', required: false, order: 1, origin: 'plugin' },
        ],
        lock: { field: 'status', in: ['posted'] },
      },
      {
        id: 'linhas',
        titleSingular: 'Linha',
        titleFieldKey: 'descricao',
        parentFieldKey: 'faturaId',
        recordLockParent: { collection: 'faturas', field: 'faturaId' },
        fields: [
          { key: 'faturaId', label: 'faturaId', type: 'text', required: false, order: 0, origin: 'plugin' },
          { key: 'descricao', label: 'descricao', type: 'text', required: false, order: 1, origin: 'plugin' },
          { key: 'valor', label: 'valor', type: 'number', required: false, order: 2, origin: 'plugin' },
          { key: 'obs', label: 'obs', type: 'text', required: false, order: 3, origin: 'plugin' },
        ],
        lock: { fromParent: true, fields: ['obs'] },
      },
    ]);
    store.set(RECORD('aberta'), { numero: '1', status: 'draft' });
    store.set(RECORD('lancada'), { numero: '2', status: 'posted' });
  });

  it('não cria linha na fatura lançada; na aberta, cria', async () => {
    await expect(repo.create(TENANT, 'linhas', { faturaId: 'lancada', descricao: 'x', valor: 1 } as never))
      .rejects.toMatchObject({ message: '@core.records/record-lock.parent-refused' });
    expect(writes).toEqual([]);
    await repo.create(TENANT, 'linhas', { faturaId: 'aberta', descricao: 'x', valor: 1 } as never);
    expect(writes).toEqual(['create']);
  });

  it('não altera a linha da fatura lançada — só o campo liberado', async () => {
    store.set(LINE('l1'), { faturaId: 'lancada', descricao: 'x', valor: 1, obs: '' });
    await expect(repo.update(TENANT, 'linhas', 'l1', { faturaId: 'lancada', descricao: 'x', valor: 2, obs: '' } as never))
      .rejects.toBeInstanceOf(RecordLockedError);
    expect(writes).toEqual([]);
    await repo.update(TENANT, 'linhas', 'l1', { faturaId: 'lancada', descricao: 'x', valor: 1, obs: 'conferida' } as never);
    expect(store.get(LINE('l1'))?.obs).toBe('conferida');
  });

  it('não muda a linha de fatura para uma lançada, nem a tira de uma lançada', async () => {
    store.set(LINE('l1'), { faturaId: 'aberta', descricao: 'x', valor: 1 });
    store.set(LINE('l2'), { faturaId: 'lancada', descricao: 'y', valor: 1 });
    await expect(repo.update(TENANT, 'linhas', 'l1', { faturaId: 'lancada' } as never)).rejects.toBeInstanceOf(RecordLockedError);
    await expect(repo.update(TENANT, 'linhas', 'l2', { faturaId: 'aberta' } as never)).rejects.toBeInstanceOf(RecordLockedError);
    expect(writes).toEqual([]);
  });

  it('não exclui a linha da fatura lançada; a da aberta, exclui', async () => {
    store.set(LINE('l1'), { faturaId: 'lancada', descricao: 'x' });
    store.set(LINE('l2'), { faturaId: 'aberta', descricao: 'y' });
    await expect(repo.delete(TENANT, 'linhas', 'l1', actor)).rejects.toBeInstanceOf(RecordLockedError);
    expect(writes).toEqual([]);
    await repo.delete(TENANT, 'linhas', 'l2', actor);
    expect(writes).toEqual([`stamp ${LINE('l2')}`, `delete ${LINE('l2')}`]);
  });

  it('a linha órfã (pai apagado ou sem pai) não trava', async () => {
    store.set(LINE('l1'), { faturaId: 'sumiu', descricao: 'x' });
    await repo.update(TENANT, 'linhas', 'l1', { faturaId: 'sumiu', descricao: 'z' } as never);
    expect(store.get(LINE('l1'))?.descricao).toBe('z');
    await repo.create(TENANT, 'linhas', { descricao: 'sem pai' } as never);
    expect(writes).toContain('create');
  });
});
