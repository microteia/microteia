import { describe, expect, it, vi } from 'vitest';
import { WorkflowDocumentRecordReader } from './WorkflowDocumentRecordReader';
import type {
  IWorkflowQueryRepository,
  WorkflowEqualityFilter,
  WorkflowQueryPage,
  WorkflowQueryRow,
} from '../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import { DOCUMENT_DATASET_MAX_SCAN } from '../../domain/schema/document/documentTemplate';
import type { ResolvedDatasetCondition } from '../../domain/schema/document/datasetConditions';
import type { RecordReader } from '../../domain/schema/memberVisibility';
import type { FirestoreIndexSpec } from '../../domain/schema/plugin/backendRequirement';
import { fakeScreenProvider } from '../../domain/repositories/fakeScreenProvider';

vi.mock('firebase-functions/v2', () => ({ logger: { warn: vi.fn() } }));

/**
 * A faixa de datas que desce ao banco pelo índice que a extensão declara (#147): a leitura cresce com o
 * período, e não com o histórico da âncora. O que estes testes provam é que a lista é a MESMA com e sem o
 * índice, que o banco recebe a faixa só quando um índice declarado serve exatamente aquela consulta, e que
 * o índice ausente no projeto devolve a leitura de sempre.
 */

const field = (key: string, type: 'text' | 'date' | 'reference', order: number, extra: Record<string, unknown> = {}) =>
  ({ key, label: key, type, required: false, order, origin: 'design' as const, ...extra });

const companies: SchemaScreen = { id: 'companies', titleSingular: 'Company', titleFieldKey: 'name', fields: [field('name', 'text', 0)] };
const orders: SchemaScreen = {
  id: 'orders',
  titleSingular: 'Order',
  titleFieldKey: 'code',
  fields: [
    field('code', 'text', 0),
    field('companyId', 'reference', 1, { refEntity: 'companies' }),
    field('date', 'date', 2),
    field('status', 'text', 3),
  ],
};
const lines: SchemaScreen = {
  id: 'lines',
  titleSingular: 'Line',
  titleFieldKey: 'product',
  fields: [field('orderId', 'reference', 0, { refEntity: 'orders' }), field('product', 'text', 1)],
};

const day = (iso: string): Date => new Date(`${iso}T12:00:00.000Z`);
const isoPlus = (iso: string, days: number): string =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type Data = Record<string, WorkflowQueryRow[]>;

/** Dois anos de pedidos diários de duas empresas, uma linha por pedido; os dias pares estão lançados. */
const buildData = (perDay = 1): Data => {
  const data: Data = { companies: [], orders: [], lines: [] };
  for (const company of ['c1', 'c2']) {
    data.companies.push({ id: company, data: { name: company } });
    for (let index = 0; index < 730 * perDay; index += 1) {
      const date = isoPlus('2025-01-01', Math.floor(index / perDay));
      const orderId = `${company}-${String(index).padStart(6, '0')}`;
      data.orders.push({ id: orderId, data: { code: orderId, companyId: company, date: day(date), status: index % 2 ? 'draft' : 'posted', owner: index % 3 ? 'bia' : 'ana' } });
      data.lines.push({ id: `${orderId}-l1`, data: { orderId, product: 'p' } });
    }
  }
  return data;
};

const RANGE_OPS = new Set(['>=', '>', '<', '<=']);
const comparable = (value: unknown): unknown => (value instanceof Date ? value.getTime() : value);

/** O Firestore no que importa: igualdade, `in` e faixa; em páginas por id ou por (campo, id); e o índice ausente. */
class FakeQueryRepository implements IWorkflowQueryRepository {
  calls: { collection: string; filters: WorkflowEqualityFilter[]; page?: WorkflowQueryPage }[] = [];
  constructor(private readonly data: Data, private readonly missingIndex = false) {}

  async queryByEquality(_tenantId: string, collection: string, filters: WorkflowEqualityFilter[], limit: number, page?: WorkflowQueryPage) {
    this.calls.push({ collection, filters, page });
    const ranged = filters.some((filter) => RANGE_OPS.has(filter.op ?? '=='));
    if (ranged && filters.some((filter) => !RANGE_OPS.has(filter.op ?? '=='))) {
      if (this.missingIndex) throw new Error('9 FAILED_PRECONDITION: The query requires an index.');
      if (page && !page.orderField) throw new Error('a faixa em páginas exige ordenar pelo campo dela');
    }
    const key = (row: WorkflowQueryRow): [number, string] =>
      [page?.orderField ? Number(comparable(row.data[page.orderField])) : 0, row.id];
    const sorted = (this.data[collection] ?? [])
      .filter((row) => filters.every((filter) => {
        const value = comparable(row.data[filter.path]);
        const wanted = comparable(filter.value);
        switch (filter.op ?? '==') {
          case 'in': return Array.isArray(filter.value) && filter.value.includes(row.data[filter.path]);
          case '>=': return (value as number) >= (wanted as number);
          case '>': return (value as number) > (wanted as number);
          case '<': return (value as number) < (wanted as number);
          case '<=': return (value as number) <= (wanted as number);
          default: return value === wanted;
        }
      }))
      .sort((left, right) => {
        const [lv, lid] = key(left);
        const [rv, rid] = key(right);
        return lv - rv || (lid < rid ? -1 : lid > rid ? 1 : 0);
      });
    if (!page?.after) return sorted.slice(0, limit);
    const cursor = (this.data[collection] ?? []).find((row) => row.id === page.after);
    if (!cursor) throw new Error('cursor apagado');
    const [cv, cid] = key(cursor);
    const from = sorted.findIndex((row) => {
      const [v, id] = key(row);
      return v > cv || (v === cv && id > cid);
    });
    return from < 0 ? [] : sorted.slice(from, from + limit);
  }
}

class FakeFetcher implements IWorkflowRecordFetcher {
  constructor(private readonly data: Data) {}
  async fetchByIds(_tenantId: string, collection: string, ids: string[]) {
    const rows = this.data[collection] ?? [];
    const byId = new Map(rows.map((row) => [row.id, row.data]));
    return new Map(ids.map((id) => [id, byId.get(id) ?? null]));
  }
}

const asc = (fieldPath: string) => ({ fieldPath, order: 'ASCENDING' as const });
const index = (collectionGroup: string, ...fields: string[]): FirestoreIndexSpec =>
  ({ collectionGroup, queryScope: 'COLLECTION', fields: fields.map(asc) });

const MARCH_THROUGH_PARENT: ResolvedDatasetCondition[] = [
  { path: 'orderId.companyId', op: 'eq', value: 'c2', fromRecord: true },
  { path: 'orderId.date', op: 'gte', value: '2026-03-01', fromRecord: true },
  { path: 'orderId.date', op: 'lte', value: '2026-03-31', fromRecord: true },
];
const MARCH_OWN: ResolvedDatasetCondition[] = [
  { path: 'companyId', op: 'eq', value: 'c2', fromRecord: true },
  { path: 'date', op: 'gte', value: '2026-03-01', fromRecord: true },
  { path: 'date', op: 'lte', value: '2026-03-31', fromRecord: true },
];

const read = async (
  conditions: ResolvedDatasetCondition[],
  options: {
    data?: Data;
    indexes?: FirestoreIndexSpec[];
    from?: string;
    screens?: SchemaScreen[];
    reader?: RecordReader | null;
    missingIndex?: boolean;
  } = {},
) => {
  const data = options.data ?? buildData();
  const queryRepository = new FakeQueryRepository(data, options.missingIndex);
  const reader = new WorkflowDocumentRecordReader(
    new FakeFetcher(data),
    fakeScreenProvider(options.screens ?? [companies, orders, lines]),
    queryRepository,
    options.indexes ? async () => options.indexes as FirestoreIndexSpec[] : undefined,
  );
  const outcome = await reader.children(
    't1',
    { name: 'list', from: options.from ?? 'lines' },
    { recordId: 'r1', conditions },
    ['product', 'code'],
    'America/Sao_Paulo',
    undefined,
    options.reader ?? null,
    10_000,
  );
  return { outcome, calls: queryRepository.calls };
};

const idsOf = (outcome: Awaited<ReturnType<typeof read>>['outcome']): string[] => {
  if (!outcome.ok) throw new Error(`${outcome.error} ${JSON.stringify(outcome.errorParams ?? {})}`);
  return outcome.value.map((record) => String(record.id)).sort();
};
const rangeOf = (filters: WorkflowEqualityFilter[]) => filters.filter((filter) => RANGE_OPS.has(filter.op ?? '=='));

describe('WorkflowDocumentRecordReader.children — faixa pelo índice declarado (#147)', () => {
  it('âncora no pai: a faixa dos pais desce pelo índice, e a lista é a mesma de sem ele', async () => {
    const without = await read(MARCH_THROUGH_PARENT);
    const withIndex = await read(MARCH_THROUGH_PARENT, { indexes: [index('orders', 'companyId', 'date')] });

    expect(idsOf(withIndex.outcome)).toEqual(idsOf(without.outcome));
    expect(idsOf(withIndex.outcome)).toHaveLength(31);
    expect(rangeOf(without.calls[0].filters)).toEqual([]);
    expect(withIndex.calls[0].collection).toBe('orders');
    expect(rangeOf(withIndex.calls[0].filters).map((filter) => filter.op)).toEqual(['>=', '<']);
    expect(withIndex.calls[0].page?.orderField).toBe('date');
  });

  it('âncora própria: a faixa da própria lista desce do mesmo jeito', async () => {
    const without = await read(MARCH_OWN, { from: 'orders' });
    const withIndex = await read(MARCH_OWN, { from: 'orders', indexes: [index('orders', 'companyId', 'date')] });

    expect(idsOf(withIndex.outcome)).toEqual(idsOf(without.outcome));
    expect(idsOf(withIndex.outcome)).toHaveLength(31);
    expect(rangeOf(withIndex.calls[0].filters)).toHaveLength(2);
  });

  it('o índice tem de servir EXATAMENTE as igualdades da consulta', async () => {
    const extra = await read(MARCH_THROUGH_PARENT, { indexes: [index('orders', 'companyId', 'status', 'date')] });
    const otherCollection = await read(MARCH_THROUGH_PARENT, { indexes: [index('lines', 'companyId', 'date')] });
    expect(rangeOf(extra.calls[0].filters)).toEqual([]);
    expect(rangeOf(otherCollection.calls[0].filters)).toEqual([]);

    const posted: ResolvedDatasetCondition[] = [...MARCH_THROUGH_PARENT, { path: 'orderId.status', op: 'in', value: ['posted'] }];
    const both = await read(posted, { indexes: [index('orders', 'companyId', 'status', 'date')] });
    expect(rangeOf(both.calls[0].filters)).toHaveLength(2);
    expect(idsOf(both.outcome)).toEqual(idsOf((await read(posted)).outcome));
  });

  it('pagina por (data, id) quando o período passa de uma página', async () => {
    const data = buildData(40);
    const { outcome, calls } = await read(MARCH_OWN, { from: 'orders', data, indexes: [index('orders', 'companyId', 'date')] });

    expect(idsOf(outcome)).toHaveLength(31 * 40);
    expect(calls.length).toBeGreaterThan(2);
    expect(calls.every((call) => call.page?.orderField === 'date')).toBe(true);
    expect(new Set(idsOf(outcome)).size).toBe(31 * 40);
  });

  it('o período curto de um histórico longo cabe no teto de leitura', async () => {
    const data = buildData(Math.ceil(DOCUMENT_DATASET_MAX_SCAN / 730) + 1);
    const { outcome, calls } = await read(MARCH_OWN, { from: 'orders', data, indexes: [index('orders', 'companyId', 'date')] });

    expect(outcome.ok).toBe(true);
    expect(calls.every((call) => rangeOf(call.filters).length === 2)).toBe(true);
    // Sem o índice, a mesma lista varre a história inteira da empresa e passa do teto.
    expect((await read(MARCH_OWN, { from: 'orders', data })).outcome).toMatchObject({
      ok: false,
      error: '@core.documents/render.dataset-scan-too-large',
    });
  }, 60_000);

  it('o índice declarado que não existe no projeto devolve a leitura de sempre, com a mesma lista', async () => {
    const without = await read(MARCH_THROUGH_PARENT);
    const fallback = await read(MARCH_THROUGH_PARENT, { indexes: [index('orders', 'companyId', 'date')], missingIndex: true });

    expect(idsOf(fallback.outcome)).toEqual(idsOf(without.outcome));
    expect(rangeOf(fallback.calls[0].filters)).toHaveLength(2);
    expect(rangeOf(fallback.calls[1].filters)).toEqual([]);
  });

  it('quem a visibilidade restringe lê o período e perde depois o que não vê', async () => {
    const restricted: SchemaScreen = {
      ...orders,
      fields: [...orders.fields, field('owner', 'reference', 4, { refEntity: 'members' })],
      memberVisibility: { userFields: ['owner'] },
    };
    const ana: RecordReader = { uid: 'ana', permissions: ['orders.read'] };
    const screens = [companies, restricted, lines];
    const without = await read(MARCH_OWN, { from: 'orders', screens, reader: ana });
    const withIndex = await read(MARCH_OWN, { from: 'orders', screens, reader: ana, indexes: [index('orders', 'companyId', 'date')] });

    expect(idsOf(withIndex.outcome)).toEqual(idsOf(without.outcome));
    expect(idsOf(withIndex.outcome).length).toBeGreaterThan(0);
    expect(idsOf(withIndex.outcome).length).toBeLessThan(31);
    expect(withIndex.calls.every((call) => call.filters.every((filter) => filter.path !== 'owner'))).toBe(true);
    expect(rangeOf(withIndex.calls[0].filters)).toHaveLength(2);
  });
});
