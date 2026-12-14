import { describe, expect, it } from 'vitest';
import { WorkflowDocumentRecordReader } from './WorkflowDocumentRecordReader';
import type {
  IWorkflowQueryRepository,
  WorkflowEqualityFilter,
  WorkflowQueryPage,
  WorkflowQueryRow,
} from '../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import type { DocumentTemplateDataset } from '../../domain/schema/document/documentTemplate';
import { DOCUMENT_DATASET_MAX_SCAN } from '../../domain/schema/document/documentTemplate';
import type { ResolvedDatasetCondition } from '../../domain/schema/document/datasetConditions';
import type { RecordReader } from '../../domain/schema/memberVisibility';
import { fakeScreenProvider } from '../../domain/repositories/fakeScreenProvider';

/**
 * A lista ancorada no PAI (#134, fase 2): as linhas dos pedidos de uma empresa num período. O que estes
 * testes provam é a leitura — os pais primeiro, os filhos deles por `in` — e que a lista sai completa
 * e na ordem declarada, ou é recusada.
 */

const companies: SchemaScreen = {
  id: 'companies',
  titleSingular: 'Company',
  titleFieldKey: 'name',
  fields: [{ key: 'name', label: 'Name', type: 'text', required: false, order: 0, origin: 'design' }],
};

const orders: SchemaScreen = {
  id: 'orders',
  titleSingular: 'Order',
  titleFieldKey: 'code',
  fields: [
    { key: 'code', label: 'Code', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'companyId', label: 'Company', type: 'reference', refEntity: 'companies', required: false, order: 1, origin: 'design' },
    { key: 'date', label: 'Date', type: 'date', required: false, order: 2, origin: 'design' },
    { key: 'status', label: 'Status', type: 'text', required: false, order: 3, origin: 'design' },
  ],
};

const lines: SchemaScreen = {
  id: 'lines',
  titleSingular: 'Line',
  titleFieldKey: 'product',
  fields: [
    { key: 'orderId', label: 'Order', type: 'reference', refEntity: 'orders', required: false, order: 0, origin: 'design' },
    { key: 'product', label: 'Product', type: 'text', required: false, order: 1, origin: 'design' },
    { key: 'kind', label: 'Kind', type: 'text', required: false, order: 2, origin: 'design' },
  ],
};

const day = (iso: string): Date => new Date(`${iso}T12:00:00.000Z`);

type Data = Record<string, WorkflowQueryRow[]>;

/** 4 empresas × 12 pedidos (um por mês) × 3 linhas; os pedidos pares estão lançados. */
const buildData = (): Data => {
  const data: Data = { companies: [], orders: [], lines: [] };
  for (const company of ['c1', 'c2', 'c3', 'c4']) {
    data.companies.push({ id: company, data: { name: company.toUpperCase() } });
    for (let month = 1; month <= 12; month += 1) {
      const mm = String(month).padStart(2, '0');
      const orderId = `${company}-o${mm}`;
      data.orders.push({
        id: orderId,
        data: { code: orderId, companyId: company, date: day(`2026-${mm}-15`), status: month % 2 === 0 ? 'posted' : 'draft', visibilityRoot: company },
      });
      for (let line = 1; line <= 3; line += 1) {
        data.lines.push({ id: `${orderId}-l${line}`, data: { orderId, product: `p${line}`, kind: line === 1 ? 'debit' : 'credit', visibilityRoot: company } });
      }
    }
  }
  return data;
};

const valueAt = (row: WorkflowQueryRow, path: string): unknown => row.data[path];

/** O Firestore no que importa aqui: igualdade e `in`, em ordem de id, a partir do cursor. */
class FakeQueryRepository implements IWorkflowQueryRepository {
  calls: { collection: string; filters: WorkflowEqualityFilter[] }[] = [];
  constructor(private readonly data: Data) {}
  async queryByEquality(_tenantId: string, collection: string, filters: WorkflowEqualityFilter[], limit: number, page?: WorkflowQueryPage) {
    this.calls.push({ collection, filters });
    const sorted = (this.data[collection] ?? [])
      .filter((row) => filters.every((filter) => {
        const value = valueAt(row, filter.path);
        if (filter.op === 'in') return Array.isArray(filter.value) && filter.value.includes(value);
        if (filter.op === 'array-contains') return Array.isArray(value) && value.includes(filter.value);
        return value === filter.value;
      }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const from = page?.after ? sorted.findIndex((row) => row.id > (page.after as string)) : 0;
    return from < 0 ? [] : sorted.slice(from, from + limit);
  }
}

class FakeFetcher implements IWorkflowRecordFetcher {
  constructor(private readonly data: Data) {}
  async fetchByIds(_tenantId: string, collection: string, ids: string[]) {
    const rows = this.data[collection] ?? [];
    return new Map(ids.map((id) => [id, rows.find((row) => row.id === id)?.data ?? null]));
  }
}

const NOV: ResolvedDatasetCondition[] = [
  { path: 'orderId.companyId', op: 'eq', value: 'c2', fromRecord: true },
  { path: 'orderId.date', op: 'gte', value: '2026-03-01' },
  { path: 'orderId.date', op: 'lte', value: '2026-04-30' },
];

const read = async (
  conditions: ResolvedDatasetCondition[],
  options: { data?: Data; screens?: SchemaScreen[]; reader?: RecordReader | null; dataset?: Partial<DocumentTemplateDataset>; ceiling?: number } = {},
) => {
  const data = options.data ?? buildData();
  const queryRepository = new FakeQueryRepository(data);
  const reader = new WorkflowDocumentRecordReader(
    new FakeFetcher(data),
    fakeScreenProvider(options.screens ?? [companies, orders, lines]),
    queryRepository,
  );
  const outcome = await reader.children(
    't1',
    { name: 'lines', from: 'lines', ...options.dataset },
    { recordId: 'r1', conditions },
    ['product'],
    'America/Sao_Paulo',
    undefined,
    options.reader ?? null,
    options.ceiling ?? 10_000,
  );
  return { outcome, calls: queryRepository.calls };
};

const idsOf = (outcome: Awaited<ReturnType<typeof read>>['outcome']): string[] => {
  if (!outcome.ok) throw new Error(`${outcome.error} ${JSON.stringify(outcome.errorParams ?? {})}`);
  return outcome.value.map((record) => String(record.id));
};

describe('WorkflowDocumentRecordReader.children — âncora pelo pai (#134, fase 2)', () => {
  it('lê os pais pela âncora, e só os filhos deles pelo `in`; a faixa de dias do pai fica em memória', async () => {
    const { outcome, calls } = await read(NOV, { dataset: { orderBy: [{ path: 'orderId.date', dir: 'asc' }, { path: 'product', dir: 'asc' }] } });
    expect(idsOf(outcome)).toEqual(['c2-o03-l1', 'c2-o03-l2', 'c2-o03-l3', 'c2-o04-l1', 'c2-o04-l2', 'c2-o04-l3']);
    expect(calls[0]).toEqual({ collection: 'orders', filters: [{ path: 'companyId', value: 'c2' }] });
    // Os 12 pedidos da empresa são lidos; dos filhos, só os dos 2 que atendem.
    expect(calls.filter((call) => call.collection === 'lines').map((call) => call.filters))
      .toEqual([[{ path: 'orderId', value: ['c2-o03', 'c2-o04'], op: 'in' }]]);
  });

  it('as igualdades do pai descem juntas; a condição do filho continua valendo', async () => {
    const { outcome, calls } = await read([
      { path: 'orderId.companyId', op: 'eq', value: 'c3', fromRecord: true },
      { path: 'orderId.status', op: 'in', value: ['posted'] },
      { path: 'kind', op: 'eq', value: 'debit' },
    ]);
    expect(idsOf(outcome)).toEqual(['c3-o02-l1', 'c3-o04-l1', 'c3-o06-l1', 'c3-o08-l1', 'c3-o10-l1', 'c3-o12-l1']);
    // `in` de um valor só desce como igualdade (#86).
    expect(calls[0].filters).toEqual([{ path: 'companyId', value: 'c3' }, { path: 'status', value: 'posted' }]);
    expect(calls[1].filters).toEqual([
      { path: 'orderId', value: ['c3-o02', 'c3-o04', 'c3-o06', 'c3-o08', 'c3-o10', 'c3-o12'], op: 'in' },
      { path: 'kind', value: 'debit' },
    ]);
  });

  it('a ordem declarada atravessa a referência e vale para a lista INTEIRA; o limit da lista curta corta só depois', async () => {
    const { outcome } = await read([{ path: 'orderId.companyId', op: 'eq', value: 'c1' }], {
      dataset: { orderBy: [{ path: 'orderId.date', dir: 'desc' }, { path: 'product', dir: 'asc' }] },
      ceiling: 100,
    });
    expect(idsOf(outcome).slice(0, 4)).toEqual(['c1-o12-l1', 'c1-o12-l2', 'c1-o12-l3', 'c1-o11-l1']);
  });

  it('nenhum pai atende: lista vazia, sem consulta aos filhos', async () => {
    const { outcome, calls } = await read([{ path: 'orderId.companyId', op: 'eq', value: 'nobody' }]);
    expect(idsOf(outcome)).toEqual([]);
    expect(calls.map((call) => call.collection)).toEqual(['orders']);
  });

  it('mais de 30 pais viram vários lotes do `in`, e cada filho entra uma vez', async () => {
    const data = buildData();
    for (let index = 13; index <= 40; index += 1) {
      const orderId = `c1-x${index}`;
      data.orders.push({ id: orderId, data: { code: orderId, companyId: 'c1', date: day('2026-06-01'), status: 'posted' } });
      data.lines.push({ id: `${orderId}-l1`, data: { orderId, product: 'p1', kind: 'debit' } });
    }
    const { outcome, calls } = await read([{ path: 'orderId.companyId', op: 'eq', value: 'c1' }], { data });
    expect(idsOf(outcome)).toHaveLength(12 * 3 + 28);
    expect(calls.filter((call) => call.collection === 'lines').map((call) => (call.filters[0].value as string[]).length)).toEqual([30, 10]);
  });

  it('a lista longa acima do teto de linhas é recusada — nunca um arquivo pela metade', async () => {
    const { outcome } = await read([{ path: 'orderId.companyId', op: 'eq', value: 'c1' }], { ceiling: 200 });
    expect(outcome.ok).toBe(true);
    const tight = await read([{ path: 'orderId.companyId', op: 'eq', value: 'c1' }], { ceiling: 101, data: (() => {
      const data = buildData();
      for (let index = 0; index < 100; index += 1) data.lines.push({ id: `c1-o01-z${String(index).padStart(3, '0')}`, data: { orderId: 'c1-o01', product: 'z', kind: 'debit' } });
      return data;
    })() });
    expect(tight.outcome).toMatchObject({ ok: false, error: '@core.documents/render.dataset-too-large', errorParams: { name: 'lines', max: '101' } });
  });

  it('o teto de LEITURA soma os pais e os filhos', async () => {
    const data: Data = { companies: [{ id: 'c1', data: { name: 'C1' } }], orders: [], lines: [] };
    const parents = DOCUMENT_DATASET_MAX_SCAN - 1000;
    for (let index = 0; index < parents; index += 1) {
      const orderId = `o${String(index).padStart(6, '0')}`;
      data.orders.push({ id: orderId, data: { code: orderId, companyId: 'c1', date: day('2026-01-01') } });
      if (index < 1001) data.lines.push({ id: `${orderId}-l1`, data: { orderId, product: 'p', kind: 'debit' } });
    }
    const { outcome } = await read([{ path: 'orderId.companyId', op: 'eq', value: 'c1' }], { data });
    expect(outcome).toMatchObject({
      ok: false,
      error: '@core.documents/render.dataset-scan-too-large',
      errorParams: { name: 'lines', max: String(DOCUMENT_DATASET_MAX_SCAN) },
    });
    // Varre de verdade 50 mil registros falsos: ~4 s sozinho, e passa dos 5 s padrão com a máquina ocupada.
  }, 30_000);

  it('um literal sobre campo próprio não toma o lugar da âncora do registro pelo pai', async () => {
    const { calls } = await read([
      { path: 'kind', op: 'eq', value: 'debit' },
      { path: 'orderId.companyId', op: 'eq', value: 'c3', fromRecord: true },
    ]);
    expect(calls[0].collection).toBe('orders');
  });

  it('sem condição do registro, o literal próprio ancora como na fase 1', async () => {
    const { calls } = await read([
      { path: 'kind', op: 'eq', value: 'debit' },
      { path: 'orderId.companyId', op: 'eq', value: 'c3' },
    ]);
    expect(calls.map((call) => call.collection)).toEqual(['lines']);
  });

  it('com âncora própria do registro, a leitura continua a da fase 1 — uma consulta aos filhos, sem ler os pais', async () => {
    const { outcome, calls } = await read([
      { path: 'orderId', op: 'eq', value: 'c4-o05', fromRecord: true },
      { path: 'orderId.status', op: 'eq', value: 'draft' },
    ]);
    expect(idsOf(outcome)).toEqual(['c4-o05-l1', 'c4-o05-l2', 'c4-o05-l3']);
    expect(calls.map((call) => call.collection)).toEqual(['lines']);
  });
});

describe('âncora pelo pai para quem a visibilidade restringe (#134, fase 2)', () => {
  // A empresa nomeia os membros e é o container; o pedido herda dela; a linha, do pedido.
  const companiesC: SchemaScreen = {
    ...companies,
    fields: [...companies.fields, { key: 'members', label: 'Members', type: 'reference', refEntity: 'members', multi: true, required: false, order: 1, origin: 'design' }],
    memberVisibility: { userFields: ['members'], container: true },
  };
  const ordersC: SchemaScreen = { ...orders, memberVisibility: { userFields: [], inheritFrom: { field: 'companyId' }, rootField: 'companyId', rootCollection: 'companies' } };
  const linesC: SchemaScreen = {
    ...lines,
    memberVisibility: { userFields: [], inheritFrom: { field: 'orderId' }, rootField: 'orderId', rootCollection: 'companies', viaCollection: 'orders' },
  };
  const chain = () => {
    const data = buildData();
    data.companies = data.companies.map((row) => ({ ...row, data: { ...row.data, members: row.id === 'c2' ? ['ana'] : ['bia'] } }));
    return data;
  };
  const ana: RecordReader = { uid: 'ana', permissions: ['companies.read', 'orders.read', 'lines.read'] };

  it('a empresa que ele vê: as linhas dela, lidas pelos pedidos e não por uma varredura do que ele vê', async () => {
    const { outcome, calls } = await read(NOV, { data: chain(), screens: [companiesC, ordersC, linesC], reader: ana });
    expect(idsOf(outcome)).toEqual(['c2-o03-l1', 'c2-o03-l2', 'c2-o03-l3', 'c2-o04-l1', 'c2-o04-l2', 'c2-o04-l3']);
    expect(calls.filter((call) => call.collection === 'lines').map((call) => call.filters))
      .toEqual([[{ path: 'orderId', value: ['c2-o03', 'c2-o04'], op: 'in' }]]);
  });

  it('a empresa que ele não vê: nenhum pedido, nenhuma linha', async () => {
    const { outcome } = await read([{ path: 'orderId.companyId', op: 'eq', value: 'c1' }], { data: chain(), screens: [companiesC, ordersC, linesC], reader: ana });
    expect(idsOf(outcome)).toEqual([]);
  });

  it('a linha que ele próprio não vê sai depois da leitura, mesmo com o pedido visível', async () => {
    const restricted: SchemaScreen = {
      ...lines,
      fields: [...lines.fields, { key: 'owner', label: 'Owner', type: 'reference', refEntity: 'members', required: false, order: 3, origin: 'design' }],
      memberVisibility: { userFields: ['owner'] },
    };
    const data = buildData();
    data.lines = data.lines.map((row) => ({ ...row, data: { ...row.data, owner: row.id.endsWith('-l1') ? 'ana' : 'bia' } }));
    const { outcome, calls } = await read(NOV, { data, screens: [companies, orders, restricted], reader: { uid: 'ana', permissions: ['lines.read', 'orders.read'] } });
    expect(idsOf(outcome)).toEqual(['c2-o03-l1', 'c2-o04-l1']);
    expect(calls.filter((call) => call.collection === 'lines').map((call) => call.filters))
      .toEqual([[{ path: 'orderId', value: ['c2-o03', 'c2-o04'], op: 'in' }]]);
  });
});
