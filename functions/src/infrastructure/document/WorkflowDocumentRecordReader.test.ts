import { describe, expect, it } from 'vitest';
import { WorkflowDocumentRecordReader } from './WorkflowDocumentRecordReader';
import type { IWorkflowQueryRepository, WorkflowQueryRow } from '../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import type { DocumentTemplateDataset } from '../../domain/schema/document/documentTemplate';
import { DOCUMENT_DATASET_MAX_SCAN } from '../../domain/schema/document/documentTemplate';
import type { ResolvedDatasetCondition } from '../../domain/schema/document/datasetConditions';
import type { WorkflowEqualityFilter } from '../../domain/repositories/IWorkflowQueryRepository';
import { fakeScreenProvider } from '../../domain/repositories/fakeScreenProvider';

const movementsScreen: SchemaScreen = {
  id: 'movimentos',
  titleSingular: 'Movimento',
  titleFieldKey: 'descricao',
  fields: [
    { key: 'processo', label: 'Processo', type: 'reference', refEntity: 'processos', required: false, order: 0, origin: 'plugin' },
    { key: 'descricao', label: 'Descrição', type: 'text', required: false, order: 1, origin: 'plugin' },
    { key: 'date', label: 'Data', type: 'date', required: false, order: 2, origin: 'plugin' },
    { key: 'time', label: 'Hora', type: 'time', required: false, order: 3, origin: 'plugin' },
  ],
};

const casesScreen: SchemaScreen = {
  id: 'processos',
  titleSingular: 'Processo',
  titleFieldKey: 'numero',
  fields: [{ key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'plugin' }],
};

const row = (id: string, data: Record<string, unknown>): WorkflowQueryRow => ({ id, data: { processo: 'p1', ...data } });

const reader = (rows: WorkflowQueryRow[]) => {
  const queryRepository: IWorkflowQueryRepository = { queryByEquality: async () => rows };
  const fetcher: IWorkflowRecordFetcher = {
    fetchByIds: async (_tenantId, _collection, ids) => new Map(ids.map((id) => [id, null])),
  };
  return new WorkflowDocumentRecordReader(fetcher, fakeScreenProvider([movementsScreen, casesScreen]), queryRepository);
};

const idsOf = async (rows: WorkflowQueryRow[], dataset: Partial<DocumentTemplateDataset>): Promise<string[]> => {
  const outcome = await reader(rows).children(
    't1',
    { name: 'movimentacoes', from: 'movimentos', via: 'processo', ...dataset },
    { recordId: 'p1' },
    [],
    'America/Sao_Paulo',
  );
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.value.map((record) => String(record.id));
};

/** O relatório de andamento: dois dias, horas fora de ordem, na ordem em que o banco devolveria. */
const movements = [
  row('m1', { date: '2026-10-20', time: '10:57' }),
  row('m2', { date: '2026-10-20', time: '11:07' }),
  row('m3', { date: '2026-10-19', time: '16:11' }),
  row('m4', { date: '2026-10-19', time: '16:13' }),
  row('m5', { date: '2026-10-19', time: '16:14' }),
  row('m6', { date: '2026-10-19', time: '16:12' }),
];

describe('WorkflowDocumentRecordReader.children — ordem do dataset', () => {
  it('ordena por data e hora quando o orderBy é uma lista', async () => {
    const ids = await idsOf(movements, {
      orderBy: [{ path: 'date', dir: 'desc' }, { path: 'time', dir: 'desc' }],
    });
    expect(ids).toEqual(['m2', 'm1', 'm5', 'm4', 'm6', 'm3']);
  });

  it('com limit, entram os mais recentes do último dia — não os que o banco devolveu primeiro', async () => {
    const ids = await idsOf(movements, {
      orderBy: [{ path: 'date', dir: 'desc' }, { path: 'time', dir: 'desc' }],
      limit: 4,
    });
    expect(ids).toEqual(['m2', 'm1', 'm5', 'm4']);
  });

  it('a forma em texto continua valendo, com o sentido de direction', async () => {
    const rows = [row('a', { date: '2026-10-01' }), row('b', { date: '2026-10-03' }), row('c', { date: '2026-10-02' })];
    expect(await idsOf(rows, { orderBy: 'date', direction: 'desc' })).toEqual(['b', 'c', 'a']);
    expect(await idsOf(rows, { orderBy: 'date' })).toEqual(['a', 'c', 'b']);
  });

  it('vazio vai por último nos dois sentidos, e o empate cai no createdAt e depois no id', async () => {
    const rows = [
      row('z', { date: '' }),
      row('y', { date: '2026-10-01', createdAt: new Date('2026-10-01T09:00:00Z') }),
      row('x', { date: '2026-10-01', createdAt: new Date('2026-10-01T10:00:00Z') }),
      row('w', { date: '2026-10-01', createdAt: new Date('2026-10-01T10:00:00Z') }),
      row('v', { date: '2026-10-02' }),
    ];
    expect(await idsOf(rows, { orderBy: [{ path: 'date', dir: 'desc' }] })).toEqual(['v', 'w', 'x', 'y', 'z']);
    expect(await idsOf(rows, { orderBy: [{ path: 'date', dir: 'asc' }] })).toEqual(['y', 'w', 'x', 'v', 'z']);
  });

  it('aceita createdAt como chave, como o latest', async () => {
    const rows = [
      row('a', { createdAt: new Date('2026-10-01T09:00:00Z') }),
      row('b', { createdAt: new Date('2026-10-03T09:00:00Z') }),
    ];
    expect(await idsOf(rows, { orderBy: [{ path: 'createdAt', dir: 'desc' }] })).toEqual(['b', 'a']);
  });

  it('sem orderBy, devolve na ordem do banco', async () => {
    expect(await idsOf(movements, {})).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);
  });
});

/**
 * #47, fase 2: o arquivo de leiaute lê a lista INTEIRA, em páginas. O banco falso responde como o
 * Firestore com cursor: ordem do id, a partir do `after`, no máximo `limit` por pedido.
 */
describe('WorkflowDocumentRecordReader.children — lista longa do arquivo de leiaute (#47)', () => {
  const many = (count: number) => Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(5, '0');
    // A data corre AO CONTRÁRIO do id: a ordem declarada não pode sair de graça da paginação.
    return row(`r${n}`, { date: `2026-${String(12 - (index % 12)).padStart(2, '0')}-01`, descricao: n });
  });

  const pagedReader = (rows: WorkflowQueryRow[]) => {
    const calls: number[] = [];
    const queryRepository: IWorkflowQueryRepository = {
      queryByEquality: async (_tenantId, _collection, _filters, limit, page) => {
        const sorted = [...rows].sort((a, b) => a.id.localeCompare(b.id));
        const from = page?.after ? sorted.findIndex((one) => one.id > page.after!) : 0;
        const slice = from < 0 ? [] : sorted.slice(from, from + limit);
        calls.push(slice.length);
        return slice;
      },
    };
    const fetcher: IWorkflowRecordFetcher = {
      fetchByIds: async (_tenantId, _collection, ids) => new Map(ids.map((id) => [id, null])),
    };
    return { calls, reader: new WorkflowDocumentRecordReader(fetcher, fakeScreenProvider([movementsScreen, casesScreen]), queryRepository) };
  };

  const read = async (rows: WorkflowQueryRow[], dataset: Partial<DocumentTemplateDataset>, ceiling: number) => {
    const { calls, reader } = pagedReader(rows);
    const outcome = await reader.children(
      't1',
      { name: 'movimentacoes', from: 'movimentos', via: 'processo', ...dataset },
      { recordId: 'p1' },
      ['descricao', 'date'],
      'America/Sao_Paulo',
      undefined,
      null,
      ceiling,
    );
    return { calls, outcome };
  };

  it('passa das 100 e traz cada registro uma vez, página a página', async () => {
    const { calls, outcome } = await read(many(1234), {}, 10_000);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value).toHaveLength(1234);
    expect(new Set(outcome.value.map((record) => record.id)).size).toBe(1234);
    expect(calls.length).toBeGreaterThan(2);
  });

  it('a ordem declarada vale para a lista INTEIRA, e o limit corta só depois dela', async () => {
    const { outcome } = await read(many(1234), { orderBy: [{ path: 'date', dir: 'asc' }], limit: 3 }, 10_000);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value.map((record) => record.date)).toEqual(['2026-01-01', '2026-01-01', '2026-01-01']);
  });

  it('acima do teto recusa com a frase própria — nunca um arquivo com parte da lista', async () => {
    const { outcome } = await read(many(1234), {}, 1000);
    expect(outcome).toMatchObject({
      ok: false,
      error: '@core.documents/render.dataset-too-large',
      errorParams: { name: 'movimentacoes', max: '1000' },
    });
  });

  it('no teto de sempre (100) continua uma consulta só, cortando no limit', async () => {
    const { calls, outcome } = await read(many(1234), {}, 100);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value).toHaveLength(100);
    expect(calls).toHaveLength(1);
  });
});

/**
 * #134: a lista com condições. O banco falso aplica as igualdades como o Firestore — `==` e `in`, pela
 * ordem do id, a partir do cursor — e guarda os filtros que recebeu.
 */
describe('WorkflowDocumentRecordReader.children — condições (#134)', () => {
  const filteringReader = (rows: WorkflowQueryRow[]) => {
    const filters: WorkflowEqualityFilter[][] = [];
    const queryRepository: IWorkflowQueryRepository = {
      queryByEquality: async (_tenantId, _collection, received, limit, page) => {
        filters.push(received);
        const matches = (one: WorkflowQueryRow) => received.every((filter) => {
          const actual = one.data[filter.path];
          return filter.op === 'in' ? (filter.value as unknown[]).includes(actual) : actual === filter.value;
        });
        const sorted = rows.filter(matches).sort((a, b) => a.id.localeCompare(b.id));
        const from = page?.after ? sorted.findIndex((one) => one.id > page.after!) : 0;
        return from < 0 ? [] : sorted.slice(from, from + limit);
      },
    };
    const fetcher: IWorkflowRecordFetcher = {
      fetchByIds: async (_tenantId, _collection, ids) => new Map(ids.map((id) => [id, null])),
    };
    return { filters, reader: new WorkflowDocumentRecordReader(fetcher, fakeScreenProvider([movementsScreen, casesScreen]), queryRepository) };
  };

  const MARCH: ResolvedDatasetCondition[] = [
    { path: 'processo', op: 'eq', value: 'p1' },
    { path: 'date', op: 'gte', value: '2026-03-01' },
    { path: 'date', op: 'lte', value: '2026-03-31' },
  ];

  /** Um ano de movimentos de dois processos, um por dia e processo. */
  const year = (): WorkflowQueryRow[] => {
    const rows: WorkflowQueryRow[] = [];
    for (let day = 0; day < 365; day += 1) {
      const date = new Date(Date.UTC(2026, 0, 1 + day, 15)).toISOString().slice(0, 10);
      rows.push(row(`a${String(day).padStart(3, '0')}`, { processo: 'p1', date, descricao: `p1 ${date}` }));
      rows.push(row(`b${String(day).padStart(3, '0')}`, { processo: 'p2', date, descricao: `p2 ${date}` }));
    }
    return rows;
  };

  const read = async (
    rows: WorkflowQueryRow[],
    conditions: ResolvedDatasetCondition[],
    dataset: Partial<DocumentTemplateDataset>,
    ceiling: number,
  ) => {
    const { filters, reader } = filteringReader(rows);
    const outcome = await reader.children(
      't1',
      { name: 'movimentacoes', from: 'movimentos', ...dataset },
      { recordId: 'r1', conditions },
      ['descricao', 'date'],
      'America/Sao_Paulo',
      undefined,
      null,
      ceiling,
    );
    return { filters, outcome };
  };

  it('a igualdade desce ao banco; a faixa de dias fica em memória e inclui o primeiro e o último dia', async () => {
    const { filters, outcome } = await read(year(), MARCH, { orderBy: [{ path: 'date', dir: 'asc' }] }, 10_000);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value).toHaveLength(31);
    expect(outcome.value[0].date).toBe('2026-03-01');
    expect(outcome.value[30].date).toBe('2026-03-31');
    expect(outcome.value.every((record) => String(record.descricao).startsWith('p1'))).toBe(true);
    expect(filters[0]).toEqual([{ path: 'processo', value: 'p1' }]);
  });

  it('a lista CURTA lê tudo o que atende antes de ordenar: os primeiros pelo declarado, não pela página', async () => {
    const { outcome } = await read(
      year(),
      [{ path: 'processo', op: 'eq', value: 'p1' }],
      { orderBy: [{ path: 'date', dir: 'desc' }], limit: 3 },
      100,
    );
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value.map((record) => record.date)).toEqual(['2026-12-31', '2026-12-30', '2026-12-29']);
  });

  it('o teto da lista longa conta o que ATENDE, e não o que foi lido', async () => {
    const { outcome } = await read(year(), MARCH, {}, 200);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value).toHaveLength(31);

    const refused = await read(year(), [{ path: 'processo', op: 'eq', value: 'p1' }], {}, 200);
    expect(refused.outcome).toMatchObject({ ok: false, error: '@core.documents/render.dataset-too-large' });
  });

  it('`in` com valor fixo desce junto da âncora', async () => {
    const rows = [
      row('x1', { processo: 'p1', descricao: 'posted' }),
      row('x2', { processo: 'p1', descricao: 'draft' }),
      row('x3', { processo: 'p1', descricao: 'reversed' }),
    ];
    const { filters, outcome } = await read(rows, [
      { path: 'processo', op: 'eq', value: 'p1' },
      { path: 'descricao', op: 'in', value: ['posted', 'reversed'] },
    ], {}, 100);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.value.map((record) => record.id)).toEqual(['x1', 'x3']);
    expect(filters[0]).toContainEqual({ path: 'processo', value: 'p1' });
  });

  it('varrer mais que o teto de leitura recusa com a frase própria, nomeando a lista', async () => {
    const rows = Array.from({ length: DOCUMENT_DATASET_MAX_SCAN + 1 }, (_, index) =>
      row(`s${String(index).padStart(6, '0')}`, { processo: 'p1', date: '2025-01-01' }));
    const { outcome } = await read(rows, MARCH, {}, 10_000);
    expect(outcome).toMatchObject({
      ok: false,
      error: '@core.documents/render.dataset-scan-too-large',
      errorParams: { name: 'movimentacoes', max: String(DOCUMENT_DATASET_MAX_SCAN) },
    });
    // Varre de verdade 50 mil linhas falsas: ~4 s sozinho, e passa dos 5 s padrão com a máquina ocupada.
  }, 30_000);
});
