import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../entities/entitySchemas';
import type { SchemaScreen } from '../schema/pathResolver';
import type { WorkflowEqualityFilter, WorkflowQueryRow } from '../repositories/IWorkflowQueryRepository';
import type { AggregateLiveDeps } from './recomputeAggregates';
import {
  AGGREGATE_CLAIM_STALE_MS,
  recomputeAggregatesForChildChange,
  sweepStaleAggregateClaims,
} from './recomputeAggregates';
import { fakeScreenProvider } from '../../domain/repositories/fakeScreenProvider';
import { fakeAggregateSettlement } from '../../domain/repositories/fakeAggregateSettlement';

const field = (overrides: Partial<FieldDefinition> & Pick<FieldDefinition, 'key' | 'label'>): FieldDefinition => ({
  type: 'text',
  required: false,
  order: 0,
  origin: 'design',
  ...overrides,
});

const screens: SchemaScreen[] = [
  {
    id: 'vendas',
    titleSingular: 'Venda',
    titleFieldKey: 'numero',
    fields: [
      field({ key: 'numero', label: 'Número' }),
      field({
        key: 'totalItens',
        label: 'Total dos itens',
        type: 'currency',
        aggregation: { from: 'itens', via: 'venda', op: 'sum', field: 'total' },
      }),
      field({
        key: 'resumo',
        label: 'Resumo',
        logic: { compute: "concat('Total: ', totalItens)" },
      }),
    ],
  },
  {
    id: 'itens',
    titleSingular: 'Item',
    titleFieldKey: 'descricao',
    fields: [
      field({ key: 'descricao', label: 'Descrição' }),
      field({ key: 'venda', label: 'Venda', type: 'reference', refEntity: 'vendas' }),
      field({ key: 'total', label: 'Total', type: 'currency' }),
    ],
  },
];

interface Harness {
  deps: AggregateLiveDeps;
  updates: { id: string; data: Record<string, unknown> }[];
  queries: { collection: string; filters: WorkflowEqualityFilter[]; fields?: readonly string[] }[];
}

const harness = (
  parents: Record<string, Record<string, unknown>>,
  children: WorkflowQueryRow[],
  schema: SchemaScreen[] = screens,
): Harness => {
  const queries: Harness['queries'] = [];
  const settlement = fakeAggregateSettlement(parents);

  return {
    updates: settlement.writes,
    queries,
    deps: {
      screenProvider: fakeScreenProvider(schema),
      queryRepository: {
        queryByEquality: async (_tenantId, collection, filters, _limit, _page, fields) => {
          queries.push({ collection, filters, fields });
          return children;
        },
      },
      settlement,
      now: () => Date.parse('2026-12-01T12:00:00Z'),
    },
  };
};

const item = (id: string, venda: string, total: number): WorkflowQueryRow => ({
  id,
  data: { venda, total },
});

describe('recomputeAggregatesForChildChange', () => {
  it('soma os filhos e grava o total no pai', async () => {
    const h = harness({ v1: { numero: '001' } }, [
      item('i1', 'v1', 10),
      item('i2', 'v1', 25),
    ]);

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      null,
      { venda: 'v1', total: 25 },
      h.deps,
    );

    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].id).toBe('v1');
    expect(h.updates[0].data.totalItens).toBe(35);
  });

  it('grava o agregado mesmo quando uma regra do campo o recusa — o valor de antes seria falso', async () => {
    const vigiado = screens.map((screen) => (screen.id !== 'vendas' ? screen : {
      ...screen,
      fields: screen.fields.map((one) => (one.key !== 'totalItens' ? one : {
        ...one,
        logic: { validate: 'value > 30' },
      })),
    }));
    const h = harness({ v1: { numero: '001', totalItens: 10 } }, [
      item('i1', 'v1', 10),
      item('i2', 'v1', 25),
    ], vigiado);

    await recomputeAggregatesForChildChange('t1', 'itens', null, { venda: 'v1', total: 25 }, h.deps);

    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].data.totalItens).toBe(35);
  });

  it('consulta a coleção do filho, filtrando só pelo vínculo com o pai', async () => {
    const h = harness({ v1: {} }, [item('i1', 'v1', 10)]);

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      null,
      { venda: 'v1', total: 10 },
      h.deps,
    );

    expect(h.queries[0].collection).toBe('itens');
    expect(h.queries[0].filters).toEqual([{ path: 'venda', value: 'v1' }]);
  });

  it('não grava quando o total já está correto — é a guarda que encerra a cascata', async () => {
    const h = harness({ v1: { totalItens: 35, resumo: 'Total: 35' } }, [
      item('i1', 'v1', 10),
      item('i2', 'v1', 25),
    ]);

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      { venda: 'v1', total: 24 },
      { venda: 'v1', total: 25 },
      h.deps,
    );

    expect(h.updates).toHaveLength(0);
  });

  it('recalcula o pai antigo E o novo quando o filho troca de pai', async () => {
    const h = harness(
      { v1: {}, v2: {} },
      [item('i1', 'v2', 10)],
    );

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      { venda: 'v1', total: 10 },
      { venda: 'v2', total: 10 },
      h.deps,
    );

    expect(h.updates.map((u) => u.id).sort()).toEqual(['v1', 'v2']);
  });

  it('exclusão do filho baixa o total do pai', async () => {
    const h = harness({ v1: { totalItens: 35 } }, [item('i1', 'v1', 10)]);

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      { venda: 'v1', total: 25 },
      null,
      h.deps,
    );

    expect(h.updates[0].data.totalItens).toBe(10);
  });

  it('recalcula o campo `compute` do pai que depende do agregado', async () => {
    const h = harness({ v1: {} }, [item('i1', 'v1', 42)]);

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      null,
      { venda: 'v1', total: 42 },
      h.deps,
    );

    expect(h.updates[0].data.resumo).toBe('Total: 42');
  });

  it('ignora a mudança que não afeta o agregado, sem consultar os filhos', async () => {
    const h = harness({ v1: {} }, [item('i1', 'v1', 10)]);

    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      { venda: 'v1', total: 10, descricao: 'antes' },
      { venda: 'v1', total: 10, descricao: 'depois' },
      h.deps,
    );

    expect(h.queries).toHaveLength(0);
    expect(h.updates).toHaveLength(0);
  });

  it('não faz nada quando nenhuma tela agrega sobre a coleção alterada', async () => {
    const h = harness({}, []);
    await recomputeAggregatesForChildChange('t1', 'persons', null, { name: 'Ana' }, h.deps);
    expect(h.queries).toHaveLength(0);
    expect(h.updates).toHaveLength(0);
  });

  it('pai inexistente não gera gravação', async () => {
    const h = harness({}, [item('i1', 'v9', 10)]);
    await recomputeAggregatesForChildChange(
      't1',
      'itens',
      null,
      { venda: 'v9', total: 10 },
      h.deps,
    );
    expect(h.updates).toHaveLength(0);
  });
});

describe('recomputeAggregatesForChildChange — latest', () => {
  const latestScreens: SchemaScreen[] = [
    {
      id: 'processos',
      titleSingular: 'Processo',
      titleFieldKey: 'numero',
      fields: [
        field({ key: 'numero', label: 'Número' }),
        field({
          key: 'resultado',
          label: 'Resultado',
          type: 'select',
          lookupCollection: 'resultados',
          aggregation: {
            from: 'movimentos',
            via: 'processo',
            op: 'latest',
            field: 'resultado',
            orderBy: [{ path: 'data', dir: 'desc' }],
            filter: 'tipo == "Decisão"',
          },
        }),
        field({
          key: 'etiquetas',
          label: 'Etiquetas',
          type: 'select',
          multi: true,
          aggregation: {
            from: 'movimentos',
            via: 'processo',
            op: 'latest',
            field: 'etiquetas',
            orderBy: [{ path: 'data', dir: 'desc' }],
          },
        }),
      ],
    },
    {
      id: 'movimentos',
      titleSingular: 'Movimento',
      titleFieldKey: 'tipo',
      fields: [
        field({ key: 'processo', label: 'Processo', type: 'reference', refEntity: 'processos' }),
        field({ key: 'tipo', label: 'Tipo' }),
        field({ key: 'data', label: 'Data', type: 'date' }),
        field({ key: 'resultado', label: 'Resultado', type: 'select', lookupCollection: 'resultados' }),
        field({ key: 'etiquetas', label: 'Etiquetas', type: 'select', multi: true }),
        field({ key: 'nota', label: 'Nota' }),
      ],
    },
  ];

  /** Um banco em memória: a consulta filtra de verdade pelo vínculo, e a gravação muda o pai. */
  const store = (
    parents: Record<string, Record<string, unknown>>,
    children: WorkflowQueryRow[],
  ) => {
    const queried: string[] = [];
    const settlement = fakeAggregateSettlement(parents);
    const deps: AggregateLiveDeps = {
      screenProvider: fakeScreenProvider(latestScreens),
      queryRepository: {
        queryByEquality: async (_tenantId, _collection, filters) => {
          queried.push(String(filters[0]?.value));
          return children.filter((row) => filters.every((one) => row.data[one.path] === one.value));
        },
      },
      settlement,
      now: () => Date.parse('2026-12-01T12:00:00Z'),
    };
    return { deps, updates: settlement.writes, queried, parents, children };
  };

  const mov = (id: string, data: Record<string, unknown>): WorkflowQueryRow =>
    ({ id, data: { processo: 'p1', tipo: 'Decisão', ...data } });

  const run = (
    s: ReturnType<typeof store>,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
  ) => recomputeAggregatesForChildChange('t1', 'movimentos', before, after, s.deps);

  it('o pai fica com o valor do filho mais recente; apagar o mais recente volta ao anterior; apagar o último esvazia', async () => {
    const a = mov('a', { data: '2026-01-10', resultado: 'procedente' });
    const b = mov('b', { data: '2026-01-11', resultado: 'improcedente' });
    const s = store({ p1: { numero: '1' } }, [a, b]);

    await run(s, null, b.data);
    expect(s.parents.p1.resultado).toBe('improcedente');

    s.children.splice(s.children.indexOf(b), 1);
    await run(s, b.data, null);
    expect(s.parents.p1.resultado).toBe('procedente');

    s.children.splice(s.children.indexOf(a), 1);
    await run(s, a.data, null);
    expect(s.parents.p1.resultado).toBeNull();
  });

  it('o filho que deixa de passar no filtro sai da conta', async () => {
    const a = mov('a', { data: '2026-01-10', resultado: 'procedente' });
    const b = mov('b', { data: '2026-01-11', resultado: 'improcedente' });
    const s = store({ p1: { resultado: 'improcedente' } }, [a, b]);

    const before = { ...b.data };
    b.data = { ...b.data, tipo: 'Despacho' };
    await run(s, before, b.data);

    expect(s.parents.p1.resultado).toBe('procedente');
  });

  it('o filho que troca de pai recalcula os dois', async () => {
    const a = mov('a', { data: '2026-01-10', resultado: 'procedente' });
    const b = mov('b', { processo: 'p2', data: '2026-01-11', resultado: 'improcedente' });
    const s = store({ p1: { resultado: 'improcedente' }, p2: {} }, [a, b]);

    await run(s, { ...b.data, processo: 'p1' }, b.data);

    expect(new Set(s.queried)).toEqual(new Set(['p1', 'p2']));
    expect(s.parents.p1.resultado).toBe('procedente');
    expect(s.parents.p2.resultado).toBe('improcedente');
  });

  it('mudar só a chave do orderBy recalcula — é ela que decide quem é o mais recente', async () => {
    const a = mov('a', { data: '2026-01-10', resultado: 'procedente' });
    const b = mov('b', { data: '2026-01-11', resultado: 'improcedente' });
    const s = store({ p1: { resultado: 'improcedente', etiquetas: null } }, [a, b]);

    const before = { ...a.data };
    a.data = { ...a.data, data: '2026-01-12' };
    await run(s, before, a.data);

    expect(s.parents.p1.resultado).toBe('procedente');
  });

  it('gravar de novo o filho sem mudar nada não regrava o pai — nem com lista', async () => {
    const a = mov('a', { data: '2026-01-10', resultado: 'procedente', etiquetas: ['x', 'y'] });
    const s = store({ p1: { resultado: 'procedente', etiquetas: ['x', 'y'] } }, [a]);

    await run(s, { ...a.data }, { ...a.data, nota: 'outra' });
    await run(s, null, { ...a.data, etiquetas: ['x', 'y'] });

    expect(s.queried.length).toBeGreaterThan(0);
    expect(s.updates).toHaveLength(0);
  });
});

describe('recomputeAggregatesForChildChange — coleção descrita por uma tela de chave diferente', () => {
  const anchor: SchemaScreen = { id: 'vendas', origin: 'builtin', titleSingular: 'vendas', titleFieldKey: '', fields: [] };
  const bound: SchemaScreen = { ...screens[0], id: 'painelVendas', collection: 'vendas' };

  it.each([
    ['a âncora chega antes da tela', [anchor, bound, screens[1]]],
    ['a âncora chega depois da tela', [bound, anchor, screens[1]]],
  ])('o filho que muda grava o agregado no pai quando %s', async (_, schema) => {
    const h = harness({ v1: { numero: '001' } }, [item('i1', 'v1', 10), item('i2', 'v1', 25)], schema);

    await recomputeAggregatesForChildChange('t1', 'itens', null, { venda: 'v1', total: 25 }, h.deps);

    expect(h.updates).toHaveLength(1);
    expect(h.updates[0]).toMatchObject({ id: 'v1', data: { totalItens: 35 } });
  });

  it('avisa no log o agregado cujo pai não resolve', async () => {
    const readOnly: SchemaScreen = { ...screens[0], id: 'members' };
    const h = harness({}, [], [readOnly, screens[1]]);
    const warnings: string[] = [];

    await recomputeAggregatesForChildChange('t1', 'itens', null, { venda: 'v1', total: 1 }, {
      ...h.deps,
      logger: { warn: (message) => warnings.push(message) },
    });

    expect(h.updates).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('members.totalItens');
  });
});

describe('recomputeAggregatesForChildChange — rajada de filhos (#80)', () => {
  const orderScreens: SchemaScreen[] = [
    {
      id: 'pedidos',
      titleSingular: 'Pedido',
      titleFieldKey: 'numero',
      fields: [
        field({ key: 'numero', label: 'Número' }),
        field({ key: 'itens', label: 'Itens', type: 'number', aggregation: { from: 'linhas', via: 'pedido', op: 'count' } }),
        field({
          key: 'pendentes',
          label: 'Pendentes',
          type: 'number',
          aggregation: { from: 'linhas', via: 'pedido', op: 'count', filter: 'isEmpty(produto)' },
        }),
        field({ key: 'total', label: 'Total', type: 'currency', aggregation: { from: 'linhas', via: 'pedido', op: 'sum', field: 'valor' } }),
        field({ key: 'pago', label: 'Pago', type: 'currency', aggregation: { from: 'pagamentos', via: 'pedido', op: 'sum', field: 'valor' } }),
      ],
    },
    {
      id: 'linhas',
      titleSingular: 'Linha',
      titleFieldKey: 'produto',
      fields: [
        field({ key: 'pedido', label: 'Pedido', type: 'reference', refEntity: 'pedidos' }),
        field({ key: 'produto', label: 'Produto' }),
        field({ key: 'valor', label: 'Valor', type: 'currency' }),
        field({ key: 'observacao', label: 'Observação' }),
      ],
    },
    {
      id: 'pagamentos',
      titleSingular: 'Pagamento',
      titleFieldKey: 'valor',
      fields: [
        field({ key: 'pedido', label: 'Pedido', type: 'reference', refEntity: 'pedidos' }),
        field({ key: 'valor', label: 'Valor', type: 'currency' }),
      ],
    },
  ];

  const NOW = Date.parse('2026-12-01T12:00:00Z');

  /**
   * Um banco em memória em que a consulta tira a FOTO dos filhos na hora em que é feita, mas só
   * devolve quando o teste solta — é o que deixa duas invocações terminarem fora de ordem.
   */
  const bench = (parents: Record<string, Record<string, unknown>>) => {
    const rows: Record<string, WorkflowQueryRow[]> = { linhas: [], pagamentos: [] };
    const queries: { collection: string; fields?: readonly string[] }[] = [];
    const held: (() => void)[] = [];
    let holdNext = false;
    let failNext = false;
    let clock = NOW;
    const settlement = fakeAggregateSettlement(parents);
    const deps: AggregateLiveDeps = {
      screenProvider: fakeScreenProvider(orderScreens),
      queryRepository: {
        queryByEquality: async (_tenantId, collection, filters, _limit, _page, fields) => {
          queries.push({ collection, fields });
          if (failNext) {
            failNext = false;
            throw new Error('instância derrubada');
          }
          const snapshot = rows[collection].filter((row) => row.data[filters[0].path] === filters[0].value);
          if (holdNext) {
            holdNext = false;
            await new Promise<void>((resolve) => held.push(resolve));
          }
          return snapshot;
        },
      },
      settlement,
      now: () => clock,
    };
    return {
      deps,
      rows,
      queries,
      settlement,
      hold: () => { holdNext = true; },
      fail: () => { failNext = true; },
      release: () => held.shift()?.(),
      advance: (ms: number) => { clock += ms; },
    };
  };

  const linha = (id: string, data: Record<string, unknown>): WorkflowQueryRow => ({ id, data: { pedido: 'p1', ...data } });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('um filho novo consulta os irmãos UMA vez e grava o pai UMA vez, com todos os agregados', async () => {
    const b = bench({ p1: { numero: '1' } });
    b.rows.linhas.push(linha('l1', { produto: 'A', valor: 10 }), linha('l2', { produto: '', valor: 5 }));

    await recomputeAggregatesForChildChange('t1', 'linhas', null, b.rows.linhas[1].data, b.deps);

    expect(b.queries).toHaveLength(1);
    expect(b.settlement.writes).toHaveLength(1);
    expect(b.settlement.writes[0].data).toMatchObject({ itens: 2, pendentes: 1, total: 15 });
    expect(b.settlement.claims.size).toBe(0);
  });

  it('traz de cada filho só as chaves que os agregados leem', async () => {
    const b = bench({ p1: {} });
    b.rows.linhas.push(linha('l1', { produto: 'A', valor: 10, observacao: 'longa' }));

    await recomputeAggregatesForChildChange('t1', 'linhas', null, b.rows.linhas[0].data, b.deps);

    expect(b.queries[0].fields).toEqual(['pedido', 'produto', 'valor']);
  });

  it('a invocação que consultou ANTES do último filho não grava por cima da que o viu', async () => {
    const b = bench({ p1: {} });
    b.rows.linhas.push(linha('l1', { produto: 'A', valor: 10 }));

    b.hold();
    const first = recomputeAggregatesForChildChange('t1', 'linhas', null, b.rows.linhas[0].data, b.deps);
    await settle();

    b.rows.linhas.push(linha('l2', { produto: 'B', valor: 30 }));
    await recomputeAggregatesForChildChange('t1', 'linhas', null, b.rows.linhas[1].data, b.deps);
    expect(b.settlement.parents.p1).toMatchObject({ itens: 2, total: 40 });

    b.release();
    await first;

    expect(b.settlement.parents.p1).toMatchObject({ itens: 2, total: 40 });
    expect(b.settlement.writes).toHaveLength(1);
    expect(b.settlement.claims.size).toBe(0);
  });

  it('o filho de OUTRA coleção não toma a vez dos agregados desta', async () => {
    const b = bench({ p1: {} });
    b.rows.linhas.push(linha('l1', { produto: 'A', valor: 10 }));
    b.rows.pagamentos.push(linha('g1', { valor: 7 }));

    b.hold();
    const linhas = recomputeAggregatesForChildChange('t1', 'linhas', null, b.rows.linhas[0].data, b.deps);
    await settle();
    await recomputeAggregatesForChildChange('t1', 'pagamentos', null, b.rows.pagamentos[0].data, b.deps);
    b.release();
    await linhas;

    expect(b.settlement.parents.p1).toMatchObject({ itens: 1, total: 10, pago: 7 });
  });

  it('a falha volta para o gatilho e deixa a marca; a varredura termina o recálculo depois do prazo', async () => {
    const b = bench({ p1: {} });
    b.rows.linhas.push(linha('l1', { produto: 'A', valor: 10 }));

    b.fail();
    await expect(
      recomputeAggregatesForChildChange('t1', 'linhas', null, b.rows.linhas[0].data, b.deps),
    ).rejects.toThrow('instância derrubada');
    expect(b.settlement.claims.size).toBe(1);

    expect(await sweepStaleAggregateClaims(b.deps, 10)).toEqual({ recomputed: 0, released: 0, failed: 0 });

    b.advance(AGGREGATE_CLAIM_STALE_MS);
    expect(await sweepStaleAggregateClaims(b.deps, 10)).toEqual({ recomputed: 1, released: 0, failed: 0 });
    expect(b.settlement.parents.p1).toMatchObject({ itens: 1, total: 10 });
    expect(b.settlement.claims.size).toBe(0);
  });

  it('a varredura só apaga a marca cujo pai não agrega mais sobre aquela coleção', async () => {
    const b = bench({ p1: {} });
    await b.settlement.claim({ tenantId: 't1', table: 'pedidos', parentId: 'p1', from: 'notas' }, new Date(NOW));
    b.advance(AGGREGATE_CLAIM_STALE_MS);

    expect(await sweepStaleAggregateClaims(b.deps, 10)).toEqual({ recomputed: 0, released: 1, failed: 0 });
    expect(b.queries).toHaveLength(0);
    expect(b.settlement.claims.size).toBe(0);
  });
});
