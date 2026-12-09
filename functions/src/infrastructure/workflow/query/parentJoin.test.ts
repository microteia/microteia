import { describe, expect, it } from 'vitest';
import type {
  IWorkflowQueryRepository,
  WorkflowEqualityFilter,
  WorkflowQueryRow,
} from '../../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../../domain/schema/pathResolver';
import type { QueryOperator, QuerySpec } from '../../../domain/schema/querySpec';
import { fakeScreenProvider } from '../../../domain/repositories/fakeScreenProvider';
import type { RecordReader } from '../../../domain/schema/memberVisibility';
import { runRecordQuery } from './runWorkflowQuery';
import type { WorkflowQueryLimits } from './runWorkflowQuery';
import { PARENT_JOIN_MAX_PARENTS } from './parentJoin';

/**
 * O filtro por um campo do PAI e a faixa de datas chegam ao banco (#128). O que estes testes provam é a
 * divisão — o que o motor pergunta ao Firestore — e que a resposta é sempre a mesma da varredura em memória.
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
    { key: 'companyId', label: 'Company', type: 'reference', refEntity: 'companies', refDenormKey: 'company', required: false, order: 1, origin: 'design' },
    { key: 'date', label: 'Date', type: 'date', required: false, order: 2, origin: 'design' },
    { key: 'status', label: 'Status', type: 'text', required: false, order: 3, origin: 'design' },
  ],
};

const lines: SchemaScreen = {
  id: 'lines',
  titleSingular: 'Line',
  titleFieldKey: 'product',
  fields: [
    { key: 'orderId', label: 'Order', type: 'reference', refEntity: 'orders', refDenormKey: 'order', required: false, order: 0, origin: 'design' },
    { key: 'product', label: 'Product', type: 'text', required: false, order: 1, origin: 'design' },
    { key: 'amount', label: 'Amount', type: 'number', required: false, order: 2, origin: 'design' },
    { key: 'shippedOn', label: 'Shipped on', type: 'date', required: false, order: 3, origin: 'design' },
  ],
};

const day = (iso: string): Date => new Date(`${iso}T12:00:00.000Z`);

/** 4 empresas × 10 pedidos (um por mês, jan a out) × 5 linhas = 200 linhas; uma linha órfã. */
const buildData = () => {
  const companyRows: WorkflowQueryRow[] = ['c1', 'c2', 'c3', 'c4'].map((id) => ({ id, data: { name: id.toUpperCase() } }));
  const orderRows: WorkflowQueryRow[] = [];
  const lineRows: WorkflowQueryRow[] = [];
  for (const company of companyRows) {
    for (let month = 1; month <= 10; month += 1) {
      const orderId = `${company.id}-o${month}`;
      const mm = String(month).padStart(2, '0');
      orderRows.push({ id: orderId, data: { code: orderId, companyId: company.id, date: day(`2026-${mm}-15`), status: month % 2 === 0 ? 'open' : 'closed', visibilityRoot: company.id } });
      for (let line = 1; line <= 5; line += 1) {
        lineRows.push({
          id: `${orderId}-l${line}`,
          data: { orderId, product: `p${line}`, amount: line * 10, shippedOn: day(`2026-${mm}-${String(line).padStart(2, '0')}`), visibilityRoot: company.id },
        });
      }
    }
  }
  lineRows.push({ id: 'orphan', data: { product: 'p1', amount: 1, shippedOn: day('2026-03-02') } });
  return { companies: companyRows, orders: orderRows, lines: lineRows };
};

const valueAt = (data: Record<string, unknown>, path: string): unknown =>
  path.split('.').reduce<unknown>((current, key) => (current as Record<string, unknown> | undefined)?.[key], data);

const compare = (left: unknown, right: unknown): number | null =>
  left instanceof Date && right instanceof Date ? left.getTime() - right.getTime() : null;

/** O Firestore no que importa aqui: igualdade, `in`, `array-contains` e faixa — e o teto de cada consulta. */
class FakeQueryRepository implements IWorkflowQueryRepository {
  calls: { collection: string; filters: WorkflowEqualityFilter[]; limit: number }[] = [];
  constructor(private readonly rows: Record<string, WorkflowQueryRow[]>) {}
  async queryByEquality(_tenantId: string, collection: string, filters: WorkflowEqualityFilter[], limit: number) {
    this.calls.push({ collection, filters, limit });
    return (this.rows[collection] ?? [])
      .filter((row) => filters.every((filter) => {
        const value = valueAt(row.data, filter.path);
        switch (filter.op) {
          case 'in': return Array.isArray(filter.value) && filter.value.includes(value);
          case 'array-contains': return Array.isArray(value) && value.includes(filter.value);
          case '>=': { const c = compare(value, filter.value); return c !== null && c >= 0; }
          case '>': { const c = compare(value, filter.value); return c !== null && c > 0; }
          case '<': { const c = compare(value, filter.value); return c !== null && c < 0; }
          case '<=': { const c = compare(value, filter.value); return c !== null && c <= 0; }
          default: return value === filter.value;
        }
      }))
      .slice(0, limit);
  }
}

class FakeFetcher implements IWorkflowRecordFetcher {
  constructor(private readonly byCollection: Record<string, WorkflowQueryRow[]>) {}
  async fetchByIds(_tenantId: string, collection: string, ids: string[]) {
    const rows = this.byCollection[collection] ?? [];
    return new Map(ids.map((id) => [id, rows.find((row) => row.id === id)?.data ?? null]));
  }
}

const setup = (data = buildData(), screens: SchemaScreen[] = [companies, orders, lines]) => {
  const queryRepository = new FakeQueryRepository(data);
  return {
    queryRepository,
    deps: { queryRepository, fetcher: new FakeFetcher(data), screenProvider: fakeScreenProvider(screens) },
  };
};

const LIMITS: WorkflowQueryLimits = { maxScan: 2000, maxResults: 2000 };

type Where = { path: string; op: QueryOperator; value: unknown };

const run = async (
  table: string,
  where: Where[],
  options: { limits?: WorkflowQueryLimits; reader?: RecordReader | null; data?: ReturnType<typeof buildData>; screens?: SchemaScreen[] } = {},
) => {
  const env = setup(options.data, options.screens);
  const spec: QuerySpec = {
    table,
    where: where.map((one) => ({ path: one.path, op: one.op, value: { kind: 'Literal', value: one.value } })),
    limit: 2000,
    projections: [],
  };
  const outcome = await runRecordQuery(spec, where.map((one) => one.value), { tenantId: 't1', reader: options.reader }, env.deps, options.limits ?? LIMITS);
  if (!outcome.ok) throw new Error(outcome.error);
  return { result: outcome.value, ids: outcome.value.results.map((record) => String(record.id)).sort(), calls: env.queryRepository.calls };
};

const MARCH: Where[] = [
  { path: 'order.companyId', op: 'eq', value: ['c2'] },
  { path: 'order.date', op: 'gte', value: '2026-03-01' },
  { path: 'order.date', op: 'lt', value: '2026-04-01' },
];

describe('o filtro por um campo do pai escolhe os filhos pelos ids dos pais (#128)', () => {
  it('lê só as linhas dos pedidos que atendem, e a resposta vem completa', async () => {
    const { ids, result, calls } = await run('lines', MARCH);
    expect(ids).toEqual(['c2-o3-l1', 'c2-o3-l2', 'c2-o3-l3', 'c2-o3-l4', 'c2-o3-l5']);
    expect(result.complete).toBe(true);
    expect(result.scanned).toBe(5);
    // O pai: a igualdade desce e o período fica em memória — juntos pediriam índice composto.
    expect(calls[0]).toMatchObject({ collection: 'orders', filters: [{ path: 'companyId', value: 'c2' }] });
    expect(calls[1]).toMatchObject({ collection: 'lines', filters: [{ path: 'orderId', value: ['c2-o3'], op: 'in' }] });
    expect(calls).toHaveLength(2);
  });

  it('a mesma resposta da varredura em memória, com as igualdades do filho junto do lote', async () => {
    const where: Where[] = [...MARCH.slice(0, 1), { path: 'product', op: 'eq', value: 'p2' }];
    const joined = await run('lines', where);
    expect(joined.ids).toEqual(Array.from({ length: 10 }, (_, index) => `c2-o${index + 1}-l2`).sort());
    expect(joined.calls[1].filters).toEqual([
      { path: 'product', value: 'p2' },
      { path: 'orderId', value: Array.from({ length: 10 }, (_, index) => `c2-o${index + 1}`), op: 'in' },
    ]);
  });

  it('o `in` do próprio filho volta para a memória: o dos pais ocupa o único da consulta', async () => {
    const { ids, calls } = await run('lines', [...MARCH, { path: 'product', op: 'in', value: ['p1', 'p4'] }]);
    expect(ids).toEqual(['c2-o3-l1', 'c2-o3-l4']);
    expect(calls[1].filters.filter((filter) => filter.op === 'in')).toHaveLength(1);
  });

  it('nenhum pai atende: nenhuma linha, sem ler a coleção das linhas', async () => {
    const { ids, result, calls } = await run('lines', [{ path: 'order.companyId', op: 'eq', value: 'c9' }]);
    expect(ids).toEqual([]);
    expect(result.complete).toBe(true);
    expect(calls.map((call) => call.collection)).toEqual(['orders']);
  });

  it('um predicado verdadeiro no filho ÓRFÃO não escolhe pelos pais — a linha sem pedido continua na resposta', async () => {
    const { ids, calls } = await run('lines', [{ path: 'order.status', op: 'neq', value: 'open' }]);
    expect(ids).toContain('orphan');
    expect(calls.map((call) => call.collection)).toEqual(['lines']);
  });

  it('com pais demais, volta à varredura de sempre — com a mesma resposta', async () => {
    const data = buildData();
    for (let index = 0; index <= PARENT_JOIN_MAX_PARENTS; index += 1) {
      data.orders.push({ id: `bulk-${index}`, data: { code: `bulk-${index}`, companyId: 'c1', status: 'open' } });
    }
    const { ids, calls } = await run('lines', [{ path: 'order.status', op: 'eq', value: 'open' }], { data });
    expect(ids).toHaveLength(4 * 5 * 5);
    expect(calls.map((call) => call.collection)).toEqual(['orders', 'lines']);
    expect(calls[1].filters).toEqual([]);
  });

  it('a varredura dos pais bateu no teto: volta à varredura de sempre, e não junta com pais parciais', async () => {
    const { calls, result } = await run('lines', [{ path: 'order.status', op: 'eq', value: 'open' }], { limits: { maxScan: 10, maxResults: 10 } });
    expect(calls[1]).toMatchObject({ collection: 'lines', filters: [] });
    expect(result.complete).toBe(false);
  });

  it('os lotes param no teto da consulta, e a resposta sai parcial', async () => {
    const { result, calls } = await run('lines', [{ path: 'order.companyId', op: 'eq', value: 'c1' }], { limits: { maxScan: 12, maxResults: 12 } });
    expect(result.scanned).toBe(12);
    expect(result.complete).toBe(false);
    expect(calls[1].limit).toBe(13);
  });

  it('mais de 30 pais viram vários lotes do `in`', async () => {
    const { ids, calls } = await run('lines', [{ path: 'order.status', op: 'in', value: ['open', 'closed'] }]);
    expect(ids).toHaveLength(200);
    expect(calls.filter((call) => call.collection === 'lines').map((call) => (call.filters[0].value as string[]).length)).toEqual([30, 10]);
  });

  it('quem a visibilidade restringe no filho também junta — e dos filhos lidos fica só o que ele vê', async () => {
    const restricted: SchemaScreen = {
      ...lines,
      fields: [...lines.fields, { key: 'owner', label: 'Owner', type: 'reference', refEntity: 'members', required: false, order: 4, origin: 'design' }],
      memberVisibility: { userFields: ['owner'] },
    };
    const data = buildData();
    data.lines = data.lines.map((row) => ({ ...row, data: { ...row.data, owner: row.id.endsWith('-l1') || row.id.endsWith('-l2') ? 'ana' : 'bia' } }));
    const { ids, calls, result } = await run('lines', MARCH, { data, screens: [companies, orders, restricted], reader: { uid: 'ana', permissions: ['lines.read'] } });
    expect(ids).toEqual(['c2-o3-l1', 'c2-o3-l2']);
    expect(result.complete).toBe(true);
    // Nenhuma consulta pelo leitor: os filhos vêm pelos pais e a visibilidade é conferida em memória.
    expect(calls.map((call) => call.collection)).toEqual(['orders', 'lines']);
    expect(calls[1].filters).toEqual([{ path: 'orderId', value: ['c2-o3'], op: 'in' }]);
  });
});

describe('a junção pelo pai para quem a visibilidade restringe (#128, fase 2)', () => {
  // A cadeia da #71: a empresa nomeia os membros e é o container; o pedido herda dela; a linha, do pedido.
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
  const SCREENS = [companiesC, ordersC, linesC];
  const ana: RecordReader = { uid: 'ana', permissions: ['companies.read', 'orders.read', 'lines.read'] };

  it('o pai que ele vê: as linhas dele, lidas pelos pedidos', async () => {
    const { ids, calls, result } = await run('lines', MARCH, { data: chain(), screens: SCREENS, reader: ana });
    expect(ids).toEqual(['c2-o3-l1', 'c2-o3-l2', 'c2-o3-l3', 'c2-o3-l4', 'c2-o3-l5']);
    expect(result.complete).toBe(true);
    expect(calls.filter((call) => call.collection === 'lines')).toEqual([
      { collection: 'lines', filters: [{ path: 'orderId', value: ['c2-o3'], op: 'in' }], limit: 2001 },
    ]);
  });

  it('o pai que ele NÃO vê não escolhe filho nenhum — a resposta é vazia, não um erro', async () => {
    const { ids, calls } = await run('lines', [{ path: 'order.companyId', op: 'eq', value: 'c3' }], { data: chain(), screens: SCREENS, reader: ana });
    expect(ids).toEqual([]);
    expect(calls.some((call) => call.collection === 'lines')).toBe(false);
  });

  it('só o período do pai: os pedidos que ele vê no mês, e as linhas deles', async () => {
    const { ids } = await run('lines', MARCH.slice(1), { data: chain(), screens: SCREENS, reader: ana });
    expect(ids).toEqual(['c2-o3-l1', 'c2-o3-l2', 'c2-o3-l3', 'c2-o3-l4', 'c2-o3-l5']);
  });

  it('o filho de uma raiz que ele não vê, sob um pai que ele vê, fica de fora', async () => {
    const data = chain();
    data.lines.push({ id: 'stray', data: { orderId: 'c2-o3', product: 'p9', amount: 1, shippedOn: day('2026-03-09'), visibilityRoot: 'c4' } });
    const { ids } = await run('lines', MARCH, { data, screens: SCREENS, reader: ana });
    expect(ids).not.toContain('stray');
  });

  it('o teto de containers vale também na junção (#74): supervisionando tudo, só a empresa do teto', async () => {
    const chefe: RecordReader = { uid: 'chefe', permissions: ['companies.read', 'orders.read', 'lines.read', 'companies.read-all'], containers: ['c1', 'c2'] };
    const { ids } = await run('lines', MARCH.slice(1), { data: chain(), screens: SCREENS, reader: chefe });
    expect(ids).toEqual(['c1-o3-l1', 'c1-o3-l2', 'c1-o3-l3', 'c1-o3-l4', 'c1-o3-l5', 'c2-o3-l1', 'c2-o3-l2', 'c2-o3-l3', 'c2-o3-l4', 'c2-o3-l5']);
  });

  it('o supervisor de UM container: a igualdade da raiz vai junto do lote dos pais', async () => {
    const chefe: RecordReader = { uid: 'chefe', permissions: ['companies.read', 'orders.read', 'lines.read', 'companies.read-all'], containers: ['c2'] };
    const { ids, calls } = await run('lines', MARCH.slice(1), { data: chain(), screens: SCREENS, reader: chefe });
    expect(ids).toEqual(['c2-o3-l1', 'c2-o3-l2', 'c2-o3-l3', 'c2-o3-l4', 'c2-o3-l5']);
    expect(calls.find((call) => call.collection === 'lines')?.filters).toEqual([
      { path: 'visibilityRoot', value: 'c2' },
      { path: 'orderId', value: ['c2-o3'], op: 'in' },
    ]);
  });

  it('a junção que bateu no teto cede à varredura de quem é restrito — que pergunta só pelo que o nomeia', async () => {
    const { calls, ids } = await run('lines', [{ path: 'order.status', op: 'eq', value: 'open' }], {
      data: chain(), screens: SCREENS, reader: ana, limits: { maxScan: 20, maxResults: 20 },
    });
    const lineCalls = calls.filter((call) => call.collection === 'lines');
    expect(lineCalls[0].filters[0]).toMatchObject({ path: 'orderId', op: 'in' });
    expect(lineCalls[lineCalls.length - 1].filters).toEqual([{ path: 'visibilityRoot', value: ['c2'], op: 'in' }]);
    expect(ids.every((id) => id.startsWith('c2-'))).toBe(true);
  });
});

describe('a faixa de datas desce quando é o único filtro do banco (#128)', () => {
  it('um período sobre um campo de data gravado vira `>=` e `<` sobre o começo do dia em UTC', async () => {
    const { ids, calls, result } = await run('lines', [
      { path: 'shippedOn', op: 'gte', value: '2026-03-02' },
      { path: 'shippedOn', op: 'lte', value: '2026-03-03' },
    ]);
    expect(calls[0].filters).toEqual([
      { path: 'shippedOn', value: new Date('2026-03-02T00:00:00.000Z'), op: '>=' },
      { path: 'shippedOn', value: new Date('2026-03-04T00:00:00.000Z'), op: '<' },
    ]);
    expect(ids).toEqual(['c1-o3-l2', 'c1-o3-l3', 'c2-o3-l2', 'c2-o3-l3', 'c3-o3-l2', 'c3-o3-l3', 'c4-o3-l2', 'c4-o3-l3', 'orphan']);
    expect(result.pushdown?.filters).toHaveLength(2);
  });

  it('`gt` um dia é a partir do dia seguinte', async () => {
    const { calls } = await run('lines', [{ path: 'shippedOn', op: 'gt', value: '2026-10-04' }]);
    expect(calls[0].filters).toEqual([{ path: 'shippedOn', value: new Date('2026-10-05T00:00:00.000Z'), op: '>=' }]);
  });

  it('um instante desce como instante', async () => {
    const at = new Date('2026-10-03T08:00:00.000Z');
    const { calls, ids } = await run('lines', [{ path: 'shippedOn', op: 'gt', value: at }]);
    expect(calls[0].filters).toEqual([{ path: 'shippedOn', value: at, op: '>' }]);
    expect(ids).toEqual(['c1-o10-l3', 'c1-o10-l4', 'c1-o10-l5', 'c2-o10-l3', 'c2-o10-l4', 'c2-o10-l5', 'c3-o10-l3', 'c3-o10-l4', 'c3-o10-l5', 'c4-o10-l3', 'c4-o10-l4', 'c4-o10-l5']);
  });

  it('ao lado de uma igualdade, a igualdade desce e a faixa fica em memória — sem índice composto', async () => {
    const { calls, ids } = await run('lines', [
      { path: 'product', op: 'eq', value: 'p1' },
      { path: 'shippedOn', op: 'gte', value: '2026-10-01' },
    ]);
    expect(calls[0].filters).toEqual([{ path: 'product', value: 'p1' }]);
    expect(ids).toEqual(['c1-o10-l1', 'c2-o10-l1', 'c3-o10-l1', 'c4-o10-l1']);
  });

  it('faixa em dois campos: só o primeiro desce', async () => {
    const { calls } = await run('orders', [
      { path: 'date', op: 'gte', value: '2026-03-01' },
      { path: 'createdAt', op: 'gte', value: '2026-01-01' },
    ]);
    expect(calls[0].filters.map((filter) => filter.path)).toEqual(['date']);
  });

  it('um valor que não é dia nem instante fica em memória', async () => {
    const { calls } = await run('lines', [{ path: 'shippedOn', op: 'gte', value: '2026-03-01T10:00' }]);
    expect(calls[0].filters).toEqual([]);
  });
});
