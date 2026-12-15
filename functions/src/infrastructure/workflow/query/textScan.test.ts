import { describe, expect, it } from 'vitest';
import type {
  IWorkflowQueryRepository,
  WorkflowEqualityFilter,
  WorkflowQueryRow,
} from '../../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../../domain/repositories/IWorkflowRecordFetcher';
import { fakeScreenProvider } from '../../../domain/repositories/fakeScreenProvider';
import type { RecordReader } from '../../../domain/schema/memberVisibility';
import type { SchemaScreen } from '../../../domain/schema/pathResolver';
import type { QueryPredicate, QuerySpec } from '../../../domain/schema/querySpec';
import { searchTermsOf } from '../../../domain/schema/recordSearch';
import { runRecordQuery } from './runWorkflowQuery';
import { recordTextQuery } from './textScan';

/**
 * A busca por texto do agente (#151). O que estes testes provam: ela lê só os registros com o termo, e tudo o
 * que vale na varredura — filtro, ordem, visibilidade, teto de container — vale sobre o que ela trouxe.
 */

const text = (key: string, order: number) => ({ key, label: key, type: 'text' as const, required: false, order, origin: 'design' as const });

const pastas: SchemaScreen = {
  id: 'pastas',
  titleSingular: 'Pasta',
  titleFieldKey: 'nome',
  fields: [
    { key: 'responsavel', label: 'Responsável', type: 'reference', refEntity: 'members', required: false, order: 0, origin: 'design' },
    text('nome', 1),
  ],
  memberVisibility: { userFields: ['responsavel'], container: true },
};

const fichas: SchemaScreen = {
  id: 'fichas',
  titleSingular: 'Ficha',
  titleFieldKey: 'nome',
  fields: [
    text('nome', 0),
    text('situacao', 1),
    { key: 'pasta', label: 'Pasta', type: 'reference', refEntity: 'pastas', required: false, order: 2, origin: 'design' },
  ],
  memberVisibility: { userFields: [], inheritFrom: { field: 'pasta' }, rootField: 'pasta', rootCollection: 'pastas' },
};

const ficha = (id: string, nome: string, situacao: string, pasta: string): WorkflowQueryRow => ({
  id,
  data: { nome, situacao, pasta, visibilityRoot: pasta, searchTerms: searchTermsOf([nome]) },
});

const ROWS: Record<string, WorkflowQueryRow[]> = {
  pastas: [
    { id: 'P1', data: { nome: 'Um', responsavel: 'ana' } },
    { id: 'P2', data: { nome: 'Dois', responsavel: 'bia' } },
  ],
  fichas: [
    ficha('f1', 'Conceição Curatela 0001234-56.2026', 'aberta', 'P1'),
    ficha('f2', 'Antônio Curatela', 'paga', 'P1'),
    ficha('f3', 'Beatriz Curatela', 'aberta', 'P2'),
    ficha('f4', 'Inventário', 'aberta', 'P1'),
  ],
};

class FakeRepository implements IWorkflowQueryRepository {
  calls: { filters: WorkflowEqualityFilter[]; limit: number }[] = [];
  async queryByEquality(_tenantId: string, collection: string, filters: WorkflowEqualityFilter[], limit: number) {
    this.calls.push({ filters, limit });
    return ROWS[collection]
      .filter((row) => filters.every(({ path, value, op }) => {
        const stored = row.data[path];
        if (op === 'array-contains') return Array.isArray(stored) && stored.includes(value);
        return op === 'in' ? Array.isArray(value) && value.includes(stored) : stored === value;
      }))
      .slice(0, limit);
  }
}

const fetcher: IWorkflowRecordFetcher = {
  fetchByIds: async (_tenantId, collection, ids) =>
    new Map(ids.map((id) => [id, ROWS[collection].find((row) => row.id === id)?.data ?? null])),
};

const run = async (
  words: string | null,
  { where = [], reader = null, orderBy, window = 500 }: {
    where?: [string, QueryPredicate['op'], unknown][];
    reader?: RecordReader | null;
    orderBy?: QuerySpec['orderBy'];
    window?: number;
  } = {},
) => {
  const repository = new FakeRepository();
  const query = words === null ? undefined : recordTextQuery(words, window) ?? undefined;
  const outcome = await runRecordQuery(
    {
      table: 'fichas',
      where: where.map(([path, op, value]) => ({ path, op, value: { kind: 'Literal' as const, value } }) as QueryPredicate),
      ...(orderBy ? { orderBy } : {}),
      limit: 100,
      projections: [],
    },
    where.map(([, , value]) => value),
    { tenantId: 't1', reader },
    { queryRepository: repository, fetcher, screenProvider: fakeScreenProvider([pastas, fichas]) },
    undefined,
    { text: query },
  );
  if (!outcome.ok) throw new Error(outcome.error);
  return { ...outcome.value, ids: outcome.value.results.map((record) => record.id), calls: repository.calls };
};

describe('a busca por texto do agente (#151)', () => {
  it('lê só os registros com o termo, numa consulta que não leva outro filtro', async () => {
    const found = await run('inventario', { where: [['situacao', 'eq', 'aberta']] });
    expect(found.ids).toEqual(['f4']);
    expect(found.scanned).toBe(1);
    expect(found.complete).toBe(true);
    expect(found.calls).toEqual([
      { filters: [{ path: 'searchTerms', value: 'inventario', op: 'array-contains' }], limit: 500 },
    ]);
    expect(found.pushdown).toBeUndefined();
  });

  it('acha pelo começo da palavra, sem acento, e o número com ou sem a pontuação', async () => {
    expect((await run('CONCEI')).ids).toEqual(['f1']);
    expect((await run('0001234-56.2026')).ids).toEqual(['f1']);
    expect((await run('0001234562026')).ids).toEqual(['f1']);
  });

  it('com várias palavras, todas precisam casar — a contagem de lidos é a do banco', async () => {
    const found = await run('curatela antonio');
    expect(found.ids).toEqual(['f2']);
    expect(found.scanned).toBe(3);
  });

  it('os filtros, o filtro por id e a ordenação valem sobre o que o texto trouxe', async () => {
    expect((await run('curatela', { where: [['situacao', 'eq', 'aberta']] })).ids).toEqual(['f1', 'f3']);
    expect((await run('curatela', { where: [['situacao', 'in', ['paga']]] })).ids).toEqual(['f2']);
    expect((await run('curatela', { where: [['id', 'in', ['f3', 'f4']]] })).ids).toEqual(['f3']);
    expect((await run('curatela', { orderBy: [{ path: 'nome', dir: 'asc' }] })).ids).toEqual(['f2', 'f3', 'f1']);
  });

  it('o leitor restrito não recebe o registro que o texto achou e ele não vê', async () => {
    const ana: RecordReader = { uid: 'ana', permissions: ['fichas.read', 'pastas.read'] };
    expect((await run('curatela', { reader: ana })).ids).toEqual(['f1', 'f2']);
    expect((await run('beatriz', { reader: ana })).ids).toEqual([]);
  });

  it('o teto de containers vale, inclusive para quem supervisiona preso a UM container', async () => {
    const chefe: RecordReader = { uid: 'chefe', permissions: ['fichas.read', 'pastas.read-all'] };
    expect((await run('curatela', { reader: chefe })).ids).toEqual(['f1', 'f2', 'f3']);
    expect((await run('curatela', { reader: { ...chefe, containers: ['P2'] } })).ids).toEqual(['f3']);
  });

  it('janela cheia é resposta parcial', async () => {
    const found = await run('curatela', { window: 2 });
    expect(found.scanned).toBe(2);
    expect(found.complete).toBe(false);
  });

  it('o `contains` continua como era: acha o meio da palavra, lendo a coleção', async () => {
    const found = await run(null, { where: [['nome', 'contains', 'tela']] });
    expect(found.ids).toEqual(['f1', 'f2', 'f3']);
    expect(found.scanned).toBe(4);
    expect((await run('tela')).ids).toEqual([]);
  });

  it('texto sem palavra de duas letras não vira busca', () => {
    expect(recordTextQuery('', 10)).toBeNull();
    expect(recordTextQuery(' a - ', 10)).toBeNull();
  });
});
