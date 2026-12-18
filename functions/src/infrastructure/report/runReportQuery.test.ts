import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { HttpsError } from 'firebase-functions/v2/https';
import type {
  IWorkflowQueryRepository,
  WorkflowEqualityFilter,
  WorkflowQueryRow,
} from '../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import { fakeScreenProvider } from '../../domain/repositories/fakeScreenProvider';
import type { WorkflowContext, WorkflowLogger } from '../../domain/entities/WorkflowContext';
import type { ReportSpec } from '../../domain/schema/report/reportSpec';
import { reportRequiredPermissions } from '../../domain/schema/report/reportSpec';
import { requireReportAccess, runReportQuery } from './runReportQuery';
import { REPORT_MAX_SCAN, REPORT_ROLLUP_MAX_GROUPS } from './reportLimits';
import type { ReportSnapshot } from '../../domain/schema/report/reportSnapshot';
import { readAggregateBackfillState } from '../../domain/schema/aggregateBackfill';
import { rollupSignature } from '../../domain/schema/rollupSpec';
import type { RollupSpec } from '../../domain/schema/rollupSpec';
import type { IRollupReader } from '../../domain/repositories/IRollupRepository';

const permissionsByUser: Record<string, string[]> = {};

vi.mock('../di/container', () => ({
  getDI: () => ({
    getTenantMemberRepository: () => ({
      getMemberPermissions: async (_tenantId: string, userId: string) => permissionsByUser[userId] ?? [],
      getMemberAccess: async (_tenantId: string, userId: string) => (permissionsByUser[userId]
        ? { userId, displayName: '', email: '', roleIds: [], permissions: permissionsByUser[userId], mfa: null }
        : null),
    }),
    getUserRepository: () => ({ getUserRole: async () => null }),
    getTenantRepository: () => ({ getById: async () => null }),
  }),
}));

const personsScreen: SchemaScreen = {
  id: 'clientes',
  titleSingular: 'Cliente',
  titleFieldKey: 'nome',
  fields: [
    { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'cidade', label: 'Cidade', type: 'text', required: false, order: 1, origin: 'design' },
    { key: 'email', label: 'E-mail', type: 'text', required: false, order: 2, origin: 'design' },
  ],
};

const processosScreen: SchemaScreen = {
  id: 'processos',
  titleSingular: 'Processo',
  titleFieldKey: 'titulo',
  fields: [
    { key: 'titulo', label: 'Título', type: 'text', required: false, order: 0, origin: 'design' },
    {
      key: 'poloAtivoIds', label: 'Polo ativo', type: 'reference', refEntity: 'clientes',
      multi: true, required: false, order: 1, origin: 'design',
    },
    {
      key: 'responsavelId', label: 'Responsável', type: 'reference', refEntity: 'clientes',
      required: false, order: 2, origin: 'design',
    },
    {
      key: 'etiquetas', label: 'Etiquetas', type: 'select', multi: true,
      required: false, order: 3, origin: 'design',
    },
  ],
};

const lancamentosScreen: SchemaScreen = {
  id: 'lancamentos',
  titleSingular: 'Lançamento',
  titleFieldKey: 'titulo',
  fields: [
    { key: 'titulo', label: 'Título', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'situacao', label: 'Situação', type: 'text', required: false, order: 1, origin: 'design' },
    { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 2, origin: 'design' },
    {
      key: 'clienteId', label: 'Cliente', type: 'reference', refEntity: 'clientes',
      refDenormKey: 'cliente', required: false, order: 3, origin: 'design',
    },
  ],
};

/**
 * O banco, no que ele faz de diferente: a igualdade que DESCE é resolvida por ele, e o que sobra
 * chega inteiro à memória. Um dublê que devolvesse tudo esconderia justamente a decisão que o motor
 * de consulta toma.
 */
class FakeQueryRepository implements IWorkflowQueryRepository {
  calls: { collection: string; filters: WorkflowEqualityFilter[]; limit: number }[] = [];
  /** `others`: as coleções APONTADAS, que a junção pelo pai consulta (#128); as demais respondem `rows`. */
  constructor(
    private readonly rows: WorkflowQueryRow[],
    private readonly others: Record<string, WorkflowQueryRow[]> = {},
  ) {}
  async queryByEquality(
    _tenantId: string,
    collection: string,
    equalityFilters: WorkflowEqualityFilter[],
    limit: number,
  ): Promise<WorkflowQueryRow[]> {
    this.calls.push({ collection, filters: equalityFilters, limit });
    return (this.others[collection] ?? this.rows).filter((row) => equalityFilters.every((filter) => {
      const value = filter.path.split('.').reduce<unknown>(
        (current, key) => (current as Record<string, unknown> | undefined)?.[key],
        row.data,
      );
      // A faixa como o Firestore a lê: só entre instantes — outro tipo nunca atende.
      const order = value instanceof Date && filter.value instanceof Date ? value.getTime() - filter.value.getTime() : null;
      switch (filter.op) {
        case 'in': return Array.isArray(filter.value) && filter.value.includes(value);
        case 'array-contains': return Array.isArray(value) && value.includes(filter.value);
        case '>=': return order !== null && order >= 0;
        case '>': return order !== null && order > 0;
        case '<': return order !== null && order < 0;
        case '<=': return order !== null && order <= 0;
        default: return value === filter.value;
      }
    })).slice(0, limit);
  }
}

class FakeFetcher implements IWorkflowRecordFetcher {
  constructor(private readonly byId: Record<string, Record<string, unknown>> = {}) {}
  async fetchByIds(_tenantId: string, _collection: string, ids: string[]) {
    return new Map(ids.map((id) => [id, this.byId[id] ?? null]));
  }
}

const logger: WorkflowLogger = { info: () => {}, warn: () => {}, error: () => {} };

const context = (): WorkflowContext => ({
  event: { id: '', tenantId: 't1', name: 'report.run', payload: {}, timestamp: new Date() },
  outputs: {},
  variables: {},
  services: { logger, now: () => new Date('2026-05-05T12:00:00.000Z') },
  logger,
  execution: { id: 'e1', workflowDefinitionId: '', tenantId: 't1' },
  actor: { userId: 'ana', name: 'Ana', photoURL: '', via: 'ui', permissions: [] },
  input: {},
});

const deps = (rows: WorkflowQueryRow[], byId: Record<string, Record<string, unknown>> = {}) => ({
  queryRepository: new FakeQueryRepository(rows, {
    clientes: Object.entries(byId).map(([id, data]) => ({ id, data })),
  }),
  fetcher: new FakeFetcher(byId),
  screenProvider: fakeScreenProvider([personsScreen, lancamentosScreen, processosScreen]),
});

const spec: ReportSpec = {
  v: 1,
  dataset: {
    table: 'lancamentos',
    dimensions: [{ key: 'situacao', path: 'situacao' }],
    measures: [{ key: 'total', op: 'sum', path: 'valor' }],
  },
  shape: { kind: 'summary', groupBy: [{ dimension: 'situacao' }], values: ['total'] },
};

const rows: WorkflowQueryRow[] = [
  { id: '1', data: { situacao: 'pago', valor: 100, clienteId: 'c1' } },
  { id: '2', data: { situacao: 'pago', valor: 200, clienteId: 'c2' } },
  { id: '3', data: { situacao: 'aberto', valor: 50, clienteId: 'c1' } },
];

const denied = async (promise: Promise<unknown>): Promise<HttpsError> => {
  try {
    await promise;
  } catch (error) {
    return error as HttpsError;
  }
  throw new Error('esperava recusa, e a chamada passou');
};

beforeEach(() => {
  for (const key of Object.keys(permissionsByUser)) delete permissionsByUser[key];
});

describe('requireReportAccess — o RBAC no servidor', () => {
  const schema = () => fakeScreenProvider([personsScreen, lancamentosScreen]).getSchemaContext('t1');

  it('exige a leitura da coleção-fonte', async () => {
    // Um agregado sobre linhas que o leitor não pode ver é como um relatório vaza dado: a contagem
    // de salários acima de X não mostra nenhum salário e revela todos.
    const error = await denied(requireReportAccess(spec, await schema(), 't1', { uid: 'ana', token: {} }));

    expect(error.code).toBe('permission-denied');
  });

  it('passa quando a leitura da fonte foi concedida', async () => {
    permissionsByUser.ana = ['lancamentos.read'];

    // Devolve o conjunto CONCEDIDO, e não `void`: é ele que o `hasPermission` de um filtro por
    // expressão consulta, e uma segunda leitura do mesmo documento de membro seria desperdício.
    await expect(requireReportAccess(spec, await schema(), 't1', { uid: 'ana', token: {} }))
      .resolves.toEqual(['lancamentos.read']);
  });

  it('exige TAMBÉM a leitura da coleção alcançada por referência', async () => {
    // A maior brecha do desenho: agrupar por `cliente.cidade` LÊ a coleção de clientes. Quem pode
    // ver Lançamentos e não pode abrir Clientes não pode receber um campo de Clientes por aqui.
    permissionsByUser.ana = ['lancamentos.read'];
    const comHop: ReportSpec = {
      ...spec,
      dataset: { ...spec.dataset, dimensions: [{ key: 'cidade', path: 'cliente.cidade' }] },
      shape: { kind: 'summary', groupBy: [{ dimension: 'cidade' }], values: ['total'] },
    };

    const error = await denied(requireReportAccess(comHop, await schema(), 't1', { uid: 'ana', token: {} }));
    expect(error.code).toBe('permission-denied');

    permissionsByUser.ana = ['lancamentos.read', 'clientes.read'];
    await expect(requireReportAccess(comHop, await schema(), 't1', { uid: 'ana', token: {} }))
      .resolves.toEqual(['lancamentos.read', 'clientes.read']);
  });

  // O guia de autoria promete que a permissão PRÓPRIA só restringe — e a callable não a cobrava: quem
  // lia a coleção via o relatório que o escritório declarou restrito.
  it('exige a permissão PRÓPRIA do relatório, além da leitura das coleções', async () => {
    permissionsByUser.ana = ['lancamentos.read'];
    const restrito: ReportSpec = { ...spec, access: { permission: 'lancamentos.margem' } };

    const error = await denied(requireReportAccess(restrito, await schema(), 't1', { uid: 'ana', token: {} }));
    expect(error.code).toBe('permission-denied');

    permissionsByUser.ana = ['lancamentos.read', 'lancamentos.margem'];
    await expect(requireReportAccess(restrito, await schema(), 't1', { uid: 'ana', token: {} })).resolves.toBeDefined();
  });

  describe('a PORTA (#33)', () => {
    const door: ReportSpec = { ...spec, access: { restricted: true } };

    it('avalizada, abre com a permissão dela sozinha — sem a leitura da coleção', async () => {
      permissionsByUser.ana = ['report-r1.view'];
      await expect(requireReportAccess(door, await schema(), 't1', { uid: 'ana', token: {} }, undefined, {
        id: 'r1', vouch: { by: 'rh', spec: door },
      })).resolves.toEqual(['report-r1.view']);
    });

    it('sem aval, ou com o spec mudado depois dele, cobra também a leitura', async () => {
      permissionsByUser.ana = ['report-r1.view'];
      const unvouched = await denied(requireReportAccess(door, await schema(), 't1', { uid: 'ana', token: {} }, undefined, { id: 'r1' }));
      expect(unvouched.code).toBe('permission-denied');

      const stale = await denied(requireReportAccess(door, await schema(), 't1', { uid: 'ana', token: {} }, undefined, {
        id: 'r1', vouch: { by: 'rh', spec: { ...door, dataset: { ...door.dataset, scanLimit: 10 } } },
      }));
      expect(stale.code).toBe('permission-denied');
    });

    it('a pré-visualização (spec cru, sem identidade) nunca é porta', async () => {
      permissionsByUser.ana = ['report-r1.view'];
      const error = await denied(requireReportAccess(door, await schema(), 't1', { uid: 'ana', token: {} }));
      expect(error.code).toBe('permission-denied');
    });
  });
});

describe('runReportQuery', () => {
  it('agrega as linhas varridas', async () => {
    const outcome = await runReportQuery({ spec, context: context(), deps: deps(rows) });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.rows.map((row) => [row.keys[0].key, row.values.total]))
      .toEqual([['aberto', 50], ['pago', 300]]);
    expect(outcome.value.totals).toEqual({ values: { total: 350 }, count: 3 });
  });

  it('varre com o teto do RELATÓRIO, não com o do fluxo', async () => {
    const d = deps(rows);
    await runReportQuery({ spec, context: context(), deps: d });

    expect((d.queryRepository as FakeQueryRepository).calls[0].limit).toBe(REPORT_MAX_SCAN);
  });

  it('diz que o resultado é COMPLETO quando a varredura não bateu no teto', async () => {
    const outcome = await runReportQuery({ spec, context: context(), deps: deps(rows) });

    expect(outcome.ok && outcome.value.complete).toBe(true);
    expect(outcome.ok && outcome.value.scanned).toBe(3);
  });

  it('admite a varredura PARCIAL — um relatório que mente é pior que um que não existe', async () => {
    // Quando a varredura bate no teto, o número exibido cobre só o que foi visto. `complete: false`
    // sobe até a tela, o cabeçalho do CSV e o rodapé da impressão: é a única falha deste desenho que
    // o leitor não teria como notar sozinho.
    const cheias = Array.from({ length: REPORT_MAX_SCAN }, (_, index) => ({
      id: String(index),
      data: { situacao: 'pago', valor: 1 },
    }));

    const outcome = await runReportQuery({ spec, context: context(), deps: deps(cheias) });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.complete).toBe(false);
    expect(outcome.value.scanned).toBe(REPORT_MAX_SCAN);
    expect(outcome.value.totals?.values.total).toBe(REPORT_MAX_SCAN);
  });

  it('recusa nomeando o problema quando o spec não vale', async () => {
    const quebrado: ReportSpec = {
      ...spec,
      shape: { kind: 'summary', groupBy: [{ dimension: 'inexistente' }], values: ['total'] },
    };

    const outcome = await runReportQuery({ spec: quebrado, context: context(), deps: deps(rows) });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toBe('@core.reports/spec.invalid');
    expect(outcome.errorParams?.detail).toContain('@core.reports/shape.dimension.unknown');
  });

  it('devolve os AVISOS junto com o resultado — degradação não é recusa', async () => {
    const comAviso: ReportSpec = {
      ...spec,
      presentation: { chart: { kind: 'bar', category: 'nao-existe' } },
    };

    const outcome = await runReportQuery({ spec: comAviso, context: context(), deps: deps(rows) });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.issues.map((issue) => issue.error)).toContain('@core.reports/chart.key.unknown');
  });

  it('o filtro que o LEITOR preencheu entra como igualdade no servidor', async () => {
    const comPrompt: ReportSpec = {
      ...spec,
      presentation: { prompts: [{ key: 'situacao', path: 'situacao', op: 'eq' }] },
    };
    const d = deps(rows);

    await runReportQuery({ spec: comPrompt, context: context(), deps: d, prompts: { situacao: 'pago' } });

    expect((d.queryRepository as FakeQueryRepository).calls[0].filters)
      .toEqual([{ path: 'situacao', value: 'pago' }]);
  });

  it('filtro sem valor preenchido não vira predicado', async () => {
    const comPrompt: ReportSpec = {
      ...spec,
      presentation: { prompts: [{ key: 'situacao', path: 'situacao', op: 'eq' }] },
    };
    const d = deps(rows);

    await runReportQuery({ spec: comPrompt, context: context(), deps: d, prompts: { situacao: '' } });

    expect((d.queryRepository as FakeQueryRepository).calls[0].filters).toEqual([]);
  });

  it('resolve o filtro de uma MEDIDA e o aplica só a ela', async () => {
    const comMedidaFiltrada: ReportSpec = {
      ...spec,
      dataset: {
        ...spec.dataset,
        measures: [
          { key: 'total', op: 'sum', path: 'valor' },
          {
            key: 'pagas', op: 'sum', path: 'valor',
            filter: [{ path: 'situacao', op: 'eq', value: { kind: 'Literal', value: 'pago' } }],
          },
        ],
      },
      shape: { kind: 'summary', groupBy: [{ dimension: 'situacao' }], values: ['total', 'pagas'] },
    };

    const outcome = await runReportQuery({ spec: comMedidaFiltrada, context: context(), deps: deps(rows) });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals).toEqual({ values: { total: 350, pagas: 300 }, count: 3 });
  });

  /**
   * O filtro sobre uma REFERÊNCIA não achava nada — nem o de um, nem o de vários.
   *
   * A linha é hidratada ANTES de o predicado ser avaliado: onde o documento guarda o id, ela traz o
   * registro apontado inteiro, e a comparação era entre esse objeto e o id que o filtro trouxe. O
   * relatório não errava o número: voltava vazio, que se lê como "não há nada assim".
   */
  describe('filtro sobre referência', () => {
    const processos: WorkflowQueryRow[] = [
      { id: '1', data: { titulo: 'A', poloAtivoIds: ['c1', 'c2'], responsavelId: 'c1', etiquetas: ['urgente', 'civel'] } },
      { id: '2', data: { titulo: 'B', poloAtivoIds: ['c3'], responsavelId: 'c3', etiquetas: ['civel'] } },
    ];
    const clientes = { c1: { nome: 'Ana' }, c2: { nome: 'Bruno' }, c3: { nome: 'Carla' } };

    const listaDe = (where: NonNullable<ReportSpec['dataset']['where']>) => ({
      v: 1 as const,
      dataset: {
        table: 'processos',
        dimensions: [{ key: 'titulo', path: 'titulo' }],
        measures: [{ key: 'qtd', op: 'count' as const }],
        where,
      },
      shape: { kind: 'tabular' as const, columns: ['titulo'] },
    });

    const idsOf = async (where: NonNullable<ReportSpec['dataset']['where']>): Promise<string[]> => {
      const outcome = await runReportQuery({
        spec: listaDe(where),
        context: context(),
        deps: deps(processos, clientes),
      });
      if (!outcome.ok) throw new Error(outcome.error);
      return (outcome.value.records ?? []).map((record) => String(record.id));
    };

    it('acha pelo apontado numa referência de VÁRIOS', async () => {
      expect(await idsOf([{ path: 'poloAtivoIds', op: 'eq', value: { kind: 'Literal', value: 'c2' } }]))
        .toEqual(['1']);
    });

    it('acha pelo apontado numa referência de UM', async () => {
      expect(await idsOf([{ path: 'responsavelId', op: 'eq', value: { kind: 'Literal', value: 'c3' } }]))
        .toEqual(['2']);
    });

    it('com vários escolhidos, atende quem tem QUALQUER UM deles', async () => {
      expect(await idsOf([{ path: 'poloAtivoIds', op: 'eq', value: { kind: 'Literal', value: ['c2', 'c3'] } }]))
        .toEqual(['1', '2']);
    });

    it('o filtro de vários que o LEITOR não preencheu não restringe nada', async () => {
      const comPrompt: ReportSpec = {
        ...listaDe([]),
        presentation: { prompts: [{ key: 'polo', path: 'poloAtivoIds', op: 'eq' }] },
      };

      const outcome = await runReportQuery({
        spec: comPrompt,
        context: context(),
        deps: deps(processos, clientes),
        prompts: { polo: [] },
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect((outcome.value.records ?? []).map((record) => String(record.id))).toEqual(['1', '2']);
    });

    /**
     * A lista de opções é um campo de vários que o caminho alcança sem salto nenhum — e por isso ia
     * ao Firestore como igualdade, onde `==` sobre um campo de lista compara a LISTA INTEIRA. A
     * consulta voltava vazia sem erro e sem aviso, indistinguível de "ninguém atende".
     */
    /**
     * A referência TERMINAL é um campo do documento: ele guarda o id, e é a hidratação — depois, em
     * memória — que põe o registro apontado no lugar dele. Tratá-la como caminho profundo mandava
     * para dentro do teto de varredura uma pergunta que o banco responde sozinho.
     */
    it('a referência de UM com um valor desce ao Firestore, como igualdade', async () => {
      const d = deps(processos, clientes);

      await runReportQuery({
        spec: listaDe([{ path: 'responsavelId', op: 'eq', value: { kind: 'Literal', value: 'c3' } }]),
        context: context(),
        deps: d,
      });

      expect((d.queryRepository as FakeQueryRepository).calls[0].filters)
        .toEqual([{ path: 'responsavelId', value: 'c3' }]);
    });

    it('o caminho que ENTRA na coleção apontada não desce — ele não existe no documento', async () => {
      const d = deps(rows);

      await runReportQuery({
        spec: {
          ...spec,
          dataset: {
            ...spec.dataset,
            where: [{ path: 'cliente.cidade', op: 'eq', value: { kind: 'Literal', value: 'Recife' } }],
          },
        },
        context: context(),
        deps: d,
      });

      // O campo do apontado escolhe os pais na coleção DELES (#128); a varredura do relatório não o leva.
      const calls = (d.queryRepository as FakeQueryRepository).calls;
      expect(calls[0]).toMatchObject({ collection: 'clientes', filters: [{ path: 'cidade', value: 'Recife' }] });
      expect(calls.slice(1).every((call) => call.filters.every((filter) => filter.path !== 'cidade'))).toBe(true);
    });

    it('a referência de VÁRIOS não desce: ali o documento guarda uma lista', async () => {
      const d = deps(processos, clientes);

      await runReportQuery({
        spec: listaDe([{ path: 'poloAtivoIds', op: 'eq', value: { kind: 'Literal', value: 'c2' } }]),
        context: context(),
        deps: d,
      });

      expect((d.queryRepository as FakeQueryRepository).calls[0].filters).toEqual([]);
    });

    it('campo de VÁRIOS raso fica em memória, e filtra por pertinência', async () => {
      const d = deps(processos, clientes);

      const outcome = await runReportQuery({
        spec: listaDe([{ path: 'etiquetas', op: 'eq', value: { kind: 'Literal', value: 'urgente' } }]),
        context: context(),
        deps: d,
      });

      expect((d.queryRepository as FakeQueryRepository).calls[0].filters).toEqual([]);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect((outcome.value.records ?? []).map((record) => String(record.id))).toEqual(['1']);
    });
  });

  /**
   * O filtro do leitor "está entre" respondido com UM valor (#2).
   *
   * O passo `run-report` pede cada filtro num campo de texto, o MCP repassa o que o agente escreveu, e
   * a tela cai num texto livre quando o caminho não descreve campo. O `in` com o texto solto não achava
   * nada, nem com o id certo, e o relatório voltava vazio.
   */
  describe('filtro "está entre" com uma resposta só', () => {
    const lista = (prompt: { key: string; path: string }): ReportSpec => ({
      v: 1,
      dataset: {
        table: 'lancamentos',
        dimensions: [{ key: 'situacao', path: 'situacao' }],
        measures: [{ key: 'total', op: 'sum', path: 'valor' }],
      },
      shape: { kind: 'tabular', columns: ['situacao'] },
      presentation: { prompts: [{ ...prompt, op: 'in' }] },
    });
    const clientes = { c1: { nome: 'Ana', cidade: 'Recife' }, c2: { nome: 'Bruno', cidade: 'Olinda' } };

    const idsOf = async (spec: ReportSpec, prompts: Record<string, unknown>): Promise<string[]> => {
      const outcome = await runReportQuery({ spec, context: context(), deps: deps(rows, clientes), prompts });
      if (!outcome.ok) throw new Error(outcome.error);
      return (outcome.value.records ?? []).map((record) => String(record.id));
    };

    it('o id solto vale como a lista de um', async () => {
      expect(await idsOf(lista({ key: 'cliente', path: 'clienteId' }), { cliente: 'c1' })).toEqual(['1', '3']);
    });

    it('atravessando a referência, também', async () => {
      expect(await idsOf(lista({ key: 'cidade', path: 'cliente.cidade' }), { cidade: 'Olinda' })).toEqual(['2']);
    });

    it('a lista continua sendo a lista', async () => {
      expect(await idsOf(lista({ key: 'cliente', path: 'clienteId' }), { cliente: ['c2', 'c1'] }))
        .toEqual(['1', '2', '3']);
    });

    it('o padrão solto do autor também vira lista', async () => {
      const spec = lista({ key: 'cliente', path: 'clienteId' });
      const comPadrao: ReportSpec = {
        ...spec,
        presentation: {
          prompts: [{ key: 'cliente', path: 'clienteId', op: 'in', default: { kind: 'Literal', value: 'c2' } }],
        },
      };

      expect(await idsOf(comPadrao, {})).toEqual(['2']);
    });
  });

  /**
   * O campo de CADA apontado, numa referência de vários — como coluna e como filtro.
   *
   * Os dois caminhos são o mesmo (`poloAtivoIds.cidade`), e era o executor que os separava: o
   * resolvedor exigia a posição do item, então o relatório era RECUSADO inteiro
   * (`dataset.dimensions[n].path: path.is-list`) no instante em que a autoria escolhia o campo — e a
   * recusa aparecia mesmo com o filtro em branco, porque a validação vem antes da resposta.
   */
  describe('o campo de cada apontado', () => {
    const processos: WorkflowQueryRow[] = [
      { id: '1', data: { titulo: 'A', poloAtivoIds: ['c1', 'c2'] } },
      { id: '2', data: { titulo: 'B', poloAtivoIds: ['c3'] } },
    ];
    const clientes = {
      c1: { nome: 'Ana', cidade: 'Recife', email: 'ana.souza@exemplo.com' },
      c2: { nome: 'Bruno', cidade: 'Olinda', email: 'bruno@exemplo.com' },
      c3: { nome: 'Carla', cidade: 'Natal', email: 'carla@exemplo.com' },
    };

    const porCidadeDoPolo = (prompts?: ReportSpec['presentation']): ReportSpec => ({
      v: 1,
      dataset: {
        table: 'processos',
        dimensions: [{ key: 'cidades', path: 'poloAtivoIds.cidade' }],
        measures: [{ key: 'qtd', op: 'count' }],
      },
      shape: { kind: 'summary', groupBy: [{ dimension: 'cidades' }], values: ['qtd'] },
      ...(prompts ? { presentation: prompts } : {}),
    });

    it('agrupa pela cidade de cada apontado', async () => {
      const outcome = await runReportQuery({
        spec: porCidadeDoPolo(),
        context: context(),
        deps: deps(processos, clientes),
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.rows.map((row) => [row.keys[0].key, row.values.qtd]))
        .toEqual([['Natal', 1], ['Recife,Olinda', 1]]);
    });

    it('o MESMO campo como filtro do leitor não recusa o relatório, e em branco não restringe', async () => {
      const spec = porCidadeDoPolo({ prompts: [{ key: 'cidade', path: 'poloAtivoIds.cidade', op: 'eq' }] });

      const emBranco = await runReportQuery({
        spec,
        context: context(),
        deps: deps(processos, clientes),
        prompts: {},
      });

      expect(emBranco.ok).toBe(true);
      if (!emBranco.ok) return;
      expect(emBranco.value.totals?.count).toBe(2);

      const respondido = await runReportQuery({
        spec,
        context: context(),
        deps: deps(processos, clientes),
        prompts: { cidade: 'Olinda' },
      });

      expect(respondido.ok).toBe(true);
      if (!respondido.ok) return;
      // Pertinência: a linha atende porque UM dos apontados dela é de Olinda.
      expect(respondido.value.rows.map((row) => row.keys[0].key)).toEqual(['Recife,Olinda']);
    });

    it('"contém" acha pelo pedaço do texto de qualquer apontado', async () => {
      // O e-mail de cada apontado é uma lista de TEXTO, e "contém" ali era comparado por igualdade
      // exata: filtrar por "alex" não achava `alexnaldo.santos@gmail.com`, e o relatório voltava
      // vazio — indistinguível de "não há nada assim".
      const spec = porCidadeDoPolo({ prompts: [{ key: 'email', path: 'poloAtivoIds.email', op: 'contains' }] });

      const outcome = await runReportQuery({
        spec,
        context: context(),
        deps: deps(processos, clientes),
        prompts: { email: 'ANA.' },
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.rows.map((row) => row.keys[0].key)).toEqual(['Recife,Olinda']);
    });

    it('o filtro FIXO sobre o campo de cada apontado também filtra por pertinência', async () => {
      const spec: ReportSpec = {
        ...porCidadeDoPolo(),
        dataset: {
          ...porCidadeDoPolo().dataset,
          where: [{ path: 'poloAtivoIds.cidade', op: 'eq', value: { kind: 'Literal', value: 'Natal' } }],
        },
      };

      const outcome = await runReportQuery({
        spec,
        context: context(),
        deps: deps(processos, clientes),
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.rows.map((row) => row.keys[0].key)).toEqual(['Natal']);
    });
  });

  describe('o filtro por EXPRESSÃO', () => {
    const com = (includeWhen: string): ReportSpec =>
      ({ ...spec, dataset: { ...spec.dataset, includeWhen } });

    it('restringe as linhas que entram na conta, e a varredura continua dizendo quantas leu', async () => {
      const outcome = await runReportQuery({
        spec: com('valor > 100'),
        context: context(),
        deps: deps(rows),
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.totals).toEqual({ values: { total: 200 }, count: 1 });
      // `scanned` é da VARREDURA: o filtro restringe o que entra na conta, não quantos documentos o
      // banco entregou — e é `scanned` que responde pela incompletude.
      expect(outcome.value.scanned).toBe(3);
    });

    it('a expressão atravessa a referência, e o hop é HIDRATADO por ela', async () => {
      // O caminho da expressão entra em `reportPaths`, que é o que alimenta o plano de hidratação.
      // Sem isso, `cliente.cidade` chegaria ausente e o filtro devolveria zero linha.
      const outcome = await runReportQuery({
        spec: com('cliente.cidade == "Recife"'),
        context: context(),
        deps: deps(rows, { c1: { cidade: 'Recife' }, c2: { cidade: 'Olinda' } }),
      });

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.totals).toEqual({ values: { total: 150 }, count: 2 });
    });

    it('a coleção que só a EXPRESSÃO alcança também é cobrada de quem lê', async () => {
      // A lista do RBAC é derivada de `reportPaths`: se a expressão pode ler a cidade do cliente, ela
      // exige a leitura de Clientes como qualquer agrupamento exigiria.
      const schema = await fakeScreenProvider([personsScreen, lancamentosScreen]).getSchemaContext('t1');
      permissionsByUser.ana = ['lancamentos.read'];

      const error = await denied(
        requireReportAccess(com('cliente.cidade == "Recife"'), schema, 't1', { uid: 'ana', token: {} }),
      );
      expect(error.code).toBe('permission-denied');
    });

    it('recusa nomeando quando a expressão não pode ser respondida', async () => {
      const outcome = await runReportQuery({
        spec: com('getVar("x") == 1'),
        context: context(),
        deps: deps(rows),
      });

      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error).toBe('@core.reports/filter.failed');
    });

    it('recusa antes de varrer quando a expressão não parseia', async () => {
      const outcome = await runReportQuery({
        spec: com('valor > '),
        context: context(),
        deps: deps(rows),
      });

      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error).toBe('@core.reports/spec.invalid');
    });

    it('`hasPermission` responde pelo conjunto do ATOR — o relatório roda como o usuário', async () => {
      const withActor = (permissions: string[]): WorkflowContext =>
        ({ ...context(), actor: { userId: 'ana', name: 'Ana', photoURL: '', via: 'ui', permissions } });

      const permitted = await runReportQuery({
        spec: com('hasPermission("<entity>.read")'),
        context: withActor(['lancamentos.read']),
        deps: deps(rows),
      });
      expect(permitted.ok && permitted.value.totals?.count).toBe(3);

      const empty = await runReportQuery({
        spec: com('hasPermission("<entity>.read")'),
        context: withActor([]),
        deps: deps(rows),
      });
      expect(empty.ok && empty.value.totals?.count).toBe(0);
    });
  });

  it('agrupa por campo de coleção relacionada, hidratando a referência', async () => {
    const comHop: ReportSpec = {
      ...spec,
      dataset: { ...spec.dataset, dimensions: [{ key: 'cidade', path: 'cliente.cidade' }] },
      shape: { kind: 'summary', groupBy: [{ dimension: 'cidade' }], values: ['total'] },
    };

    const outcome = await runReportQuery({
      spec: comHop,
      context: context(),
      deps: deps(rows, { c1: { cidade: 'Recife' }, c2: { cidade: 'Olinda' } }),
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.rows.map((row) => [row.keys[0].key, row.values.total]))
      .toEqual([['Olinda', 200], ['Recife', 150]]);
  });
});

describe('runReportQuery — a visibilidade por registro', () => {
  /**
   * O relatório conta só o que QUEM O RODA vê: um total que somasse a linha que a regra lhe esconde
   * contaria o sigilo dela — "R$ 350 em aberto" diz que existe o que ela não pode abrir.
   */
  const atendimentos: SchemaScreen = {
    id: 'atendimentos',
    titleSingular: 'Atendimento',
    titleFieldKey: 'titulo',
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'situacao', label: 'Situação', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 2, origin: 'design' },
      { key: 'responsavel', label: 'Responsável', type: 'reference', refEntity: 'members', required: false, order: 3, origin: 'design' },
      { key: 'equipe', label: 'Equipe', type: 'reference', refEntity: 'members', multi: true, required: false, order: 4, origin: 'design' },
    ],
    memberVisibility: { userFields: ['responsavel', 'equipe'] },
  };
  const total: ReportSpec = {
    v: 1,
    dataset: {
      table: 'atendimentos',
      dimensions: [{ key: 'situacao', path: 'situacao' }],
      measures: [{ key: 'total', op: 'sum', path: 'valor' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'situacao' }], values: ['total'] },
  };
  const linhas: WorkflowQueryRow[] = [
    { id: 'a1', data: { situacao: 'aberto', valor: 100, responsavel: 'ana', equipe: [] } },
    { id: 'a2', data: { situacao: 'aberto', valor: 200, responsavel: 'bia', equipe: ['ana'] } },
    { id: 'b1', data: { situacao: 'aberto', valor: 50, responsavel: 'bia', equipe: [] } },
  ];
  const restrito = (rows: WorkflowQueryRow[]) => ({
    queryRepository: new FakeQueryRepository(rows),
    fetcher: new FakeFetcher(),
    screenProvider: fakeScreenProvider([atendimentos]),
  });
  const totalOf = (outcome: Awaited<ReturnType<typeof runReportQuery>>): unknown =>
    outcome.ok ? outcome.value.rows[0]?.values.total : outcome.error;

  it('quem não supervisiona soma só o que o nomeia', async () => {
    const outcome = await runReportQuery({
      spec: total,
      context: { ...context(), reader: { uid: 'ana', permissions: ['atendimentos.read'] } },
      deps: restrito(linhas),
    });
    expect(totalOf(outcome)).toBe(300);
  });

  it('quem supervisiona, e a automação (sem leitor), somam tudo', async () => {
    const chefe = await runReportQuery({
      spec: total,
      context: { ...context(), reader: { uid: 'chefe', permissions: ['atendimentos.read', 'atendimentos.read-all'] } },
      deps: restrito(linhas),
    });
    const automacao = await runReportQuery({ spec: total, context: context(), deps: restrito(linhas) });
    expect(totalOf(chefe)).toBe(350);
    expect(totalOf(automacao)).toBe(350);
  });
});

describe('runReportQuery — o filtro obrigatório, o padrão e o período', () => {
  const contasScreen: SchemaScreen = {
    id: 'contas',
    titleSingular: 'Conta',
    titleFieldKey: 'titulo',
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'situacao', label: 'Situação', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 2, origin: 'design' },
      { key: 'vencimento', label: 'Vencimento', type: 'date', required: false, order: 3, origin: 'design' },
    ],
  };

  // `context()` fixa hoje em 2026-05-05: maio é "este mês", abril é "o mês passado".
  const contas: WorkflowQueryRow[] = [
    { id: 'a', data: { situacao: 'pago', valor: 10, vencimento: new Date('2026-04-30T12:00:00.000Z') } },
    { id: 'b', data: { situacao: 'pago', valor: 20, vencimento: new Date('2026-05-01T12:00:00.000Z') } },
    { id: 'c', data: { situacao: 'aberto', valor: 40, vencimento: new Date('2026-05-31T12:00:00.000Z') } },
    { id: 'd', data: { situacao: 'aberto', valor: 80, vencimento: new Date('2026-06-01T12:00:00.000Z') } },
  ];

  const contasDeps = () => ({
    queryRepository: new FakeQueryRepository(contas),
    fetcher: new FakeFetcher(),
    screenProvider: fakeScreenProvider([contasScreen]),
  });

  const porPeriodo = (prompt: Partial<NonNullable<NonNullable<ReportSpec['presentation']>['prompts']>[number]>): ReportSpec => ({
    v: 1,
    dataset: {
      table: 'contas',
      dimensions: [{ key: 'situacao', path: 'situacao' }],
      measures: [{ key: 'total', op: 'sum', path: 'valor' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'situacao' }], values: ['total'] },
    presentation: { prompts: [{ key: 'mes', path: 'vencimento', op: 'gte', control: 'period', ...prompt }] },
  });

  const totalOf = (outcome: Awaited<ReturnType<typeof runReportQuery>>): number | null | undefined =>
    (outcome.ok ? outcome.value.totals?.values.total : undefined);

  it('o período vira o intervalo de dias no fuso do escritório', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({}), context: context(), deps: contasDeps(), prompts: { mes: 'this-month' },
    });

    expect(totalOf(outcome)).toBe(60);
  });

  it('sem a chave, vale o PADRÃO do autor', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({ default: { kind: 'Literal', value: 'last-month' } }),
      context: context(),
      deps: contasDeps(),
      prompts: {},
    });

    expect(totalOf(outcome)).toBe(10);
  });

  it('a chave enviada VAZIA é "sem restrição" — o padrão não volta por cima do leitor', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({ default: { kind: 'Literal', value: 'last-month' } }),
      context: context(),
      deps: contasDeps(),
      prompts: { mes: null },
    });

    expect(totalOf(outcome)).toBe(150);
  });

  it('o obrigatório sem resposta RECUSA, nomeando o filtro', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({ required: true }), context: context(), deps: contasDeps(), prompts: {},
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBe('@core.reports/prompt.required.missing');
      expect(outcome.errorParams).toEqual({ keys: 'mes' });
    }
  });

  it('o período DESCONHECIDO recusa, nomeando o filtro — não roda sem o recorte', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({}), context: context(), deps: contasDeps(), prompts: { mes: 'last-12-meses' },
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBe('@core.reports/prompt.period.unknown');
      expect(outcome.errorParams).toEqual({ key: 'mes', value: 'last-12-meses' });
    }
  });

  it('o período PARAMETRIZADO vira o intervalo de calendário, e o deslocado também (#4)', async () => {
    const run = async (mes: string) => totalOf(await runReportQuery({
      spec: porPeriodo({}), context: context(), deps: contasDeps(), prompts: { mes },
    }));

    expect(await run('last-2-months')).toBe(70);
    expect(await run('previous-1-months')).toBe(await run('last-month'));
    expect(await run('last-1-months-offset-1')).toBe(await run('last-month'));
  });

  it('o período que não é texto também recusa', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({}), context: context(), deps: contasDeps(), prompts: { mes: ['this-month'] },
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.errorParams).toEqual({ key: 'mes', value: '["this-month"]' });
  });

  it('a resposta fora da lista recusa mesmo com um padrão válido — o padrão não a substitui', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({ default: { kind: 'Literal', value: 'this-month' } }),
      context: context(),
      deps: contasDeps(),
      prompts: { mes: 'este-mes' },
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toBe('@core.reports/prompt.period.unknown');
  });

  describe('o início aberto e os limites do período (#126)', () => {
    const extrato = (openStart: boolean): ReportSpec => ({
      v: 1,
      dataset: {
        table: 'contas',
        dimensions: [{ key: 'situacao', path: 'situacao' }],
        measures: [
          { key: 'total', op: 'sum', path: 'valor' },
          { key: 'antes', op: 'sum', path: 'valor', filter: [{ path: 'vencimento', op: 'lt', value: { kind: 'Prompt', key: 'mes', bound: 'from' } }] },
          {
            key: 'noPeriodo', op: 'sum', path: 'valor', filter: [
              { path: 'vencimento', op: 'gte', value: { kind: 'Prompt', key: 'mes', bound: 'from' } },
              { path: 'vencimento', op: 'lt', value: { kind: 'Prompt', key: 'mes', bound: 'until' } },
            ],
          },
        ],
      },
      shape: { kind: 'summary', groupBy: [{ dimension: 'situacao' }], values: ['total', 'antes', 'noPeriodo'] },
      presentation: {
        prompts: [{
          key: 'mes', path: 'vencimento', op: 'gte', control: 'period', required: true,
          default: { kind: 'Literal', value: 'this-month' }, ...(openStart ? { openStart: true } : {}),
        }],
      },
    });
    const totaisDe = (outcome: Awaited<ReturnType<typeof runReportQuery>>) => (outcome.ok ? outcome.value.totals?.values : null);

    it('com o início aberto, as linhas de antes entram, e cada medida escolhe a sua parte', async () => {
      const outcome = await runReportQuery({ spec: extrato(true), context: context(), deps: contasDeps(), prompts: {} });

      // `d` vence em junho, depois do fim de maio: o fim continua recortando.
      expect(totaisDe(outcome)).toMatchObject({ total: 70, antes: 10, noPeriodo: 60 });
    });

    it('sem ele, o período recorta o início, e o saldo anterior não tem linha nenhuma', async () => {
      const outcome = await runReportQuery({ spec: extrato(false), context: context(), deps: contasDeps(), prompts: {} });

      expect(totaisDe(outcome)).toMatchObject({ total: 60, noPeriodo: 60 });
      expect(totaisDe(outcome)?.antes ?? 0).toBe(0);
    });
  });

  it('o obrigatório com padrão roda — o padrão É a resposta', async () => {
    const outcome = await runReportQuery({
      spec: porPeriodo({ required: true, default: { kind: 'Literal', value: 'this-month' } }),
      context: context(),
      deps: contasDeps(),
      prompts: {},
    });

    expect(totalOf(outcome)).toBe(60);
  });
});

describe('runReportQuery — o detalhamento', () => {
  it('devolve os registros do recorte clicado, pelo mesmo caminho do número', async () => {
    const outcome = await runReportQuery({
      spec, context: context(), deps: deps(rows), drill: { keys: [{ dimension: 'situacao', key: 'pago' }] },
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.drill?.matched).toBe(2);
      expect(outcome.drill?.records.map((record) => record.id).sort()).toEqual(['1', '2']);
    }
  });

  it('o relatório que desligou o detalhamento recusa o pedido feito à mão', async () => {
    const fechado: ReportSpec = { ...spec, presentation: { drillDown: { enabled: false } } };
    const outcome = await runReportQuery({
      spec: fechado, context: context(), deps: deps(rows), drill: { keys: [] },
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toBe('@core.reports/drill.disabled');
  });
});

describe('runReportQuery — dimensão calculada com faixas', () => {
  it('calcula no servidor, depois do filtro, e agrupa pela faixa', async () => {
    const porFaixa: ReportSpec = {
      v: 1,
      dataset: {
        table: 'lancamentos',
        includeWhen: 'situacao == "pago" || valor < 100',
        dimensions: [{ key: 'faixa', path: '', expression: 'valor * 2', buckets: [{ key: 'baixo', lt: 300 }, { key: 'alto' }] }],
        measures: [{ key: 'total', op: 'sum', path: 'valor' }],
      },
      shape: { kind: 'summary', groupBy: [{ dimension: 'faixa' }], values: ['total'] },
    };
    const outcome = await runReportQuery({ spec: porFaixa, context: context(), deps: deps(rows) });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.rows.map((row) => [row.keys[0].key, row.values.total])).toEqual([
      ['baixo', 150],
      ['alto', 200],
    ]);
  });
});


describe('runReportQuery — com ou sem registros relacionados', () => {
  /** O dublê que SEPARA as coleções: o cruzamento lê duas, e um banco de uma coleção só mentiria. */
  class ByCollection implements IWorkflowQueryRepository {
    constructor(private readonly data: Record<string, WorkflowQueryRow[]>) {}
    async queryByEquality(_tenantId: string, collection: string, filters: WorkflowEqualityFilter[]) {
      return (this.data[collection] ?? []).filter((row) => filters.every((filter) => row.data[filter.path] === filter.value));
    }
  }
  const clientes: WorkflowQueryRow[] = [
    { id: 'c1', data: { nome: 'Ana', cidade: 'Salvador' } },
    { id: 'c2', data: { nome: 'Bia', cidade: 'Salvador' } },
    { id: 'c3', data: { nome: 'Caio', cidade: 'Recife' } },
  ];
  const relacionados = {
    clientes,
    lancamentos: [
      { id: 'l1', data: { situacao: 'aberto', valor: 10, clienteId: 'c1' } },
      { id: 'l2', data: { situacao: 'pago', valor: 99, clienteId: 'c2' } },
    ],
    processos: [{ id: 'p1', data: { titulo: 'P', poloAtivoIds: ['c1', 'c3'] } }],
  };
  const depsRelated = () => ({
    queryRepository: new ByCollection(relacionados),
    fetcher: new FakeFetcher(),
    screenProvider: fakeScreenProvider([personsScreen, lancamentosScreen, processosScreen]),
  });
  const porCliente = (related: NonNullable<ReportSpec['dataset']['related']>): ReportSpec => ({
    v: 1,
    dataset: {
      table: 'clientes',
      related,
      dimensions: [{ key: 'nome', path: 'nome' }],
      measures: [{ key: 'qtd', op: 'count' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'nome' }], values: ['qtd'] },
  });
  const nomes = async (related: NonNullable<ReportSpec['dataset']['related']>) => {
    const outcome = await runReportQuery({ spec: porCliente(related), context: context(), deps: depsRelated() });
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.value.rows.map((row) => row.keys[0].key).sort();
  };

  it('SEM lançamento em aberto: quem não tem nenhum que atenda', async () => {
    expect(await nomes([{
      table: 'lancamentos', via: 'clienteId', mode: 'without',
      where: [{ path: 'situacao', op: 'eq', value: { kind: 'Literal', value: 'aberto' } }],
    }])).toEqual(['Bia', 'Caio']);
  });

  it('COM lançamento, e a expressão sobre o RELACIONADO restringe quais contam', async () => {
    expect(await nomes([{ table: 'lancamentos', via: 'clienteId', mode: 'with' }])).toEqual(['Ana', 'Bia']);
    expect(await nomes([{ table: 'lancamentos', via: 'clienteId', mode: 'with', includeWhen: 'valor > 50' }])).toEqual(['Bia']);
  });

  it('a referência múltipla conta para cada apontado, e duas condições valem juntas', async () => {
    expect(await nomes([{ table: 'processos', via: 'poloAtivoIds', mode: 'with' }])).toEqual(['Ana', 'Caio']);
    expect(await nomes([
      { table: 'processos', via: 'poloAtivoIds', mode: 'with' },
      { table: 'lancamentos', via: 'clienteId', mode: 'without' },
    ])).toEqual(['Caio']);
  });

  it('o campo de ligação que não aponta para a coleção do relatório é recusado', async () => {
    const outcome = await runReportQuery({
      spec: porCliente([{ table: 'lancamentos', via: 'situacao', mode: 'without' }]),
      context: context(),
      deps: depsRelated(),
    });
    expect(outcome.ok).toBe(false);
    expect((outcome.issues ?? []).map((issue) => issue.error)).toContain('@core.reports/related.via.not-reference');
  });

  it('o relacionado é LIDO: a permissão de leitura dele é cobrada como a da fonte', async () => {
    const ctx = await fakeScreenProvider([personsScreen, lancamentosScreen, processosScreen]).getSchemaContext('t1');
    expect(reportRequiredPermissions(porCliente([{ table: 'lancamentos', via: 'clienteId', mode: 'without' }]), ctx))
      .toEqual(expect.arrayContaining(['clientes.read', 'lancamentos.read']));
  });
});

describe('runReportQuery — o total respondido pelo banco quando a varredura não alcança tudo', () => {
  const muitos: WorkflowQueryRow[] = Array.from({ length: REPORT_MAX_SCAN + 500 }, (_, index) => ({
    id: `r${index}`,
    data: { situacao: index % 2 === 0 ? 'pago' : 'aberto', valor: 2, titulo: `t${index}` },
  }));
  /** O banco de verdade: a varredura para no teto; a agregação conta todos os que atendem. */
  class ComAgregacao extends FakeQueryRepository {
    aggregated = 0;
    async queryByEquality(tenantId: string, collection: string, filters: WorkflowEqualityFilter[], limit: number) {
      return (await super.queryByEquality(tenantId, collection, filters, limit)).slice(0, limit);
    }
    async aggregateByEquality(_t: string, _c: string, filters: WorkflowEqualityFilter[], measures: { key: string; op: string }[]) {
      this.aggregated += 1;
      const all = muitos.filter((row) => filters.every((filter) => row.data[filter.path] === filter.value));
      return {
        count: all.length,
        values: Object.fromEntries(measures.map((measure) => [
          measure.key,
          measure.op === 'count' ? all.length : all.reduce((sum, row) => sum + Number(row.data.valor), 0),
        ])),
      };
    }
  }
  const pagos: ReportSpec = {
    v: 1,
    dataset: {
      table: 'lancamentos',
      where: [{ path: 'situacao', op: 'eq', value: { kind: 'Literal', value: 'pago' } }],
      dimensions: [{ key: 'titulo', path: 'titulo' }],
      measures: [{ key: 'qtd', op: 'count' }, { key: 'total', op: 'sum', path: 'valor' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'titulo' }], values: ['qtd', 'total'] },
  };
  const run = (spec: ReportSpec, rowsIn: WorkflowQueryRow[]) => {
    const repo = new ComAgregacao(rowsIn);
    return runReportQuery({
      spec,
      context: context(),
      deps: { queryRepository: repo, fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([personsScreen, lancamentosScreen, processosScreen]) },
    }).then((outcome) => ({ outcome, repo }));
  };

  it('a varredura parcial ganha o total de TODOS, e os grupos continuam parciais', async () => {
    const { outcome } = await run({ ...pagos, dataset: { ...pagos.dataset, where: [] } }, muitos);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.complete).toBe(false);
    expect(outcome.value.totalsExact).toBe(true);
    expect(outcome.value.totals).toEqual({ count: REPORT_MAX_SCAN + 500, values: { qtd: REPORT_MAX_SCAN + 500, total: (REPORT_MAX_SCAN + 500) * 2 } });
  });

  it('o relatório que cabe no teto não pergunta ao banco — o número é o de sempre', async () => {
    const { outcome, repo } = await run(pagos, muitos.slice(0, 10));
    expect(repo.aggregated).toBe(0);
    expect(outcome.ok && outcome.value.totalsExact).toBeFalsy();
  });

  it('com filtro que fica em memória, o banco não responde — o total segue parcial e dito', async () => {
    const { outcome, repo } = await run({ ...pagos, dataset: { ...pagos.dataset, includeWhen: 'valor > 0', where: [] } }, muitos);
    expect(repo.aggregated).toBe(0);
    expect(outcome.ok && outcome.value.complete).toBe(false);
    expect(outcome.ok && outcome.value.totalsExact).toBeFalsy();
  });
});

describe('runReportQuery — a série de instantâneos', () => {
  const day = (d: number) => new Date(Date.UTC(2026, 10, d, 8));
  const photo = (id: string, takenAt: Date, rows: Record<string, unknown>[], definition = 'v1'): ReportSnapshot => ({
    id, report: 'situacao', takenAt, definition, rows, totals: {}, count: 0, complete: true, truncated: false,
    takenBy: null, expiresAt: day(30),
  });
  const series = (snapshots: ReportSnapshot[], source: ReportSpec | null = spec) => ({
    reports: { find: async (_t: string, key: string) => (source && key === 'situacao' ? { id: 'r1', key, title: 'Por situação', spec: source } : null) },
    snapshots: {
      save: async () => 'x',
      series: async (_t: string, key: string) => (key === 'situacao' ? snapshots : []),
    },
  });
  // A série: o total em aberto por SEMANA — a data da foto como dimensão, a medida da origem como linha.
  const seriesSpec: ReportSpec = {
    v: 1,
    dataset: {
      kind: 'snapshot',
      table: 'situacao',
      where: [{ path: 'situacao', op: 'eq', value: { kind: 'Literal', value: 'aberto' } }],
      dimensions: [{ key: 'semana', path: 'takenAt', granularity: 'day' }],
      measures: [{ key: 'emAberto', op: 'sum', path: 'total' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'semana' }], values: ['emAberto'] },
  };

  it('cada foto vira linhas, e o agregador de sempre monta a série — com a data da foto como dimensão', async () => {
    const outcome = await runReportQuery({
      spec: seriesSpec, context: context(), deps: deps([]),
      series: series([
        photo('a', day(2), [{ situacao: 'aberto', total: 50, count: 1 }, { situacao: 'pago', total: 300, count: 2 }]),
        photo('b', day(9), [{ situacao: 'aberto', total: 80, count: 2 }]),
      ]),
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.rows.map((row) => [row.keys[0].key, row.values.emAberto])).toEqual([['2026-11-02', 50], ['2026-11-09', 80]]);
    expect(outcome.value.series).toEqual({
      snapshots: 2, first: day(2).toISOString(), last: day(9).toISOString(), definitionChanged: false, partial: false,
    });
    expect(outcome.issues.map((issue) => issue.error)).not.toContain('@core.reports/snapshot.definition-changed');
  });

  it('a definição da origem mudou no meio da série: avisa, e não recusa', async () => {
    const outcome = await runReportQuery({
      spec: seriesSpec, context: context(), deps: deps([]),
      series: series([photo('a', day(2), [], 'v1'), photo('b', day(9), [], 'v2')]),
    });
    expect(outcome.ok && outcome.issues.map((issue) => issue.error)).toContain('@core.reports/snapshot.definition-changed');
  });

  it('sem fotos ainda, a série existe e está vazia — não é erro', async () => {
    const outcome = await runReportQuery({ spec: seriesSpec, context: context(), deps: deps([]), series: series([]) });
    expect(outcome.ok && outcome.value.series?.snapshots).toBe(0);
  });

  it('recusa a série sem origem, a série de série e o executor sem acesso às fotos', async () => {
    const semOrigem = await runReportQuery({ spec: seriesSpec, context: context(), deps: deps([]), series: series([], null) });
    expect(semOrigem).toMatchObject({ ok: false, error: '@core.reports/snapshot.source-missing' });
    const deSerie = await runReportQuery({ spec: seriesSpec, context: context(), deps: deps([]), series: series([], seriesSpec) });
    expect(deSerie).toMatchObject({ ok: false, error: '@core.reports/snapshot.of-series' });
    const semFotos = await runReportQuery({ spec: seriesSpec, context: context(), deps: deps([]) });
    expect(semFotos).toMatchObject({ ok: false, error: '@core.reports/snapshot.unavailable' });
  });

  it('quem lê a série precisa poder ler o relatório de ORIGEM; sem a origem, recusa fechado', async () => {
    const schema = await fakeScreenProvider([personsScreen, lancamentosScreen]).getSchemaContext('t1');
    const reader = series([]).reports;
    const error = await denied(requireReportAccess(seriesSpec, schema, 't1', { uid: 'ana', token: {} }, reader));
    expect(error.code).toBe('permission-denied');

    permissionsByUser.ana = ['lancamentos.read'];
    await expect(requireReportAccess(seriesSpec, schema, 't1', { uid: 'ana', token: {} }, reader)).resolves.toEqual(['lancamentos.read']);

    const semLeitor = await denied(requireReportAccess(seriesSpec, schema, 't1', { uid: 'ana', token: {} }));
    expect(semLeitor.code).toBe('permission-denied');
  });
});

describe('runReportQuery — o rollup (#62)', () => {
  const porContaMes: RollupSpec = {
    name: 'por-conta-mes',
    groupBy: ['conta', 'mes'],
    measures: [{ key: 'debito', op: 'sum', field: 'debito' }, { key: 'linhas', op: 'count' }],
  };
  const linhasScreen: SchemaScreen = {
    id: 'linhas',
    titleSingular: 'Linha',
    titleFieldKey: 'conta',
    fields: [
      { key: 'conta', label: 'Conta', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'mes', label: 'Mês', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'debito', label: 'Débito', type: 'currency', required: false, order: 2, origin: 'design' },
      { key: 'dono', label: 'Dono', type: 'reference', refEntity: 'members', required: false, order: 3, origin: 'design' },
    ],
    rollups: [porContaMes],
  };
  const rollupSpec: ReportSpec = {
    v: 1,
    dataset: {
      kind: 'rollup',
      table: 'linhas',
      rollup: 'por-conta-mes',
      where: [{ path: 'conta', op: 'eq', value: { kind: 'Literal', value: '1.1' } }],
      dimensions: [{ key: 'mes', path: 'mes' }],
      measures: [{ key: 'debito', op: 'sum', path: 'debito' }, { key: 'linhas', op: 'sum', path: 'linhas' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'mes' }], values: ['debito', 'linhas'], grandTotal: true },
  };
  const groups = [
    { id: 'g1', keys: { conta: '1.1', mes: '2026-03' }, values: { debito: 187300, linhas: 4200 } },
    { id: 'g2', keys: { conta: '1.1', mes: '2026-04' }, values: { debito: 90000, linhas: 1800 } },
    { id: 'g3', keys: { conta: '2.1', mes: '2026-03' }, values: { debito: 5, linhas: 1 } },
  ];
  const reconciled = { 'por-conta-mes': rollupSignature(porContaMes) };
  const reader = (state: { reconciled: Record<string, string> } | null = { reconciled }) => {
    const reads: { filters: unknown; limit: number }[] = [];
    return {
      reads,
      readGroups: async (_t: string, query: { filters: ReadonlyArray<{ path: string; value: unknown; op?: string }>; limit: number }) => {
        reads.push({ filters: query.filters, limit: query.limit });
        return groups.filter((group) => query.filters.every((filter) => {
          const key = (group.keys as Record<string, unknown>)[filter.path];
          return Array.isArray(filter.value) ? filter.value.includes(key) : key === filter.value;
        }));
      },
      readJobState: async () => (state ? readAggregateBackfillState({ status: 'done', reconciled: state.reconciled }) : null),
    };
  };
  const rollupDeps = (screen: SchemaScreen = linhasScreen) => ({ ...deps([]), screenProvider: fakeScreenProvider([screen]) });

  it('lê os grupos já somados — exato, sem varrer registro nenhum — e a chave filtrada desce ao banco', async () => {
    const fake = reader();
    const outcome = await runReportQuery({ spec: rollupSpec, context: context(), deps: rollupDeps(), rollups: fake });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.rows.map((row) => [row.keys[0].key, row.values.debito, row.values.linhas])).toEqual([
      ['2026-03', 187300, 4200], ['2026-04', 90000, 1800],
    ]);
    expect(outcome.value.totals?.values).toMatchObject({ debito: 277300, linhas: 6000 });
    expect(outcome.value.complete).toBe(true);
    expect(fake.reads[0].filters).toEqual([{ path: 'conta', value: '1.1' }]);
  });

  it('a chave respondida como LISTA desce também: a de um como igualdade, a de vários como `in` (#86)', async () => {
    const comConta = (value: unknown): ReportSpec => ({
      ...rollupSpec,
      dataset: { ...rollupSpec.dataset, where: [{ path: 'conta', op: 'eq', value: { kind: 'Literal', value } }] },
    });

    const uma = reader();
    await runReportQuery({ spec: comConta(['1.1']), context: context(), deps: rollupDeps(), rollups: uma });
    expect(uma.reads[0].filters).toEqual([{ path: 'conta', value: '1.1' }]);

    const varias = reader();
    const outcome = await runReportQuery({ spec: comConta(['1.1', '2.1']), context: context(), deps: rollupDeps(), rollups: varias });
    expect(varias.reads[0].filters).toEqual([{ path: 'conta', value: ['1.1', '2.1'], op: 'in' }]);
    expect(outcome.ok && outcome.value.totals?.values).toMatchObject({ debito: 277305, linhas: 6001 });
  });

  it('só um `in` desce por leitura: o segundo fica para a memória, que confere todos', async () => {
    const fake = reader();
    const spec: ReportSpec = {
      ...rollupSpec,
      dataset: {
        ...rollupSpec.dataset,
        where: [
          { path: 'conta', op: 'in', value: { kind: 'Literal', value: ['1.1', '2.1'] } },
          { path: 'mes', op: 'in', value: { kind: 'Literal', value: ['2026-03', '2026-05'] } },
        ],
      },
    };
    const outcome = await runReportQuery({ spec, context: context(), deps: rollupDeps(), rollups: fake });
    expect(fake.reads[0].filters).toEqual([{ path: 'conta', value: ['1.1', '2.1'], op: 'in' }]);
    expect(outcome.ok && outcome.value.rows.map((row) => row.keys[0].key)).toEqual(['2026-03']);
  });

  describe('o saldo: a medida que compara com a resposta do filtro (#126)', () => {
    const saldoSpec = (prompt: { required?: boolean } = { required: true }): ReportSpec => ({
      v: 1,
      dataset: {
        kind: 'rollup',
        table: 'linhas',
        rollup: 'por-conta-mes',
        dimensions: [{ key: 'conta', path: 'conta' }],
        measures: [
          { key: 'antes', op: 'sum', path: 'debito', filter: [{ path: 'mes', op: 'lt', value: { kind: 'Prompt', key: 'mes' } }] },
          { key: 'noMes', op: 'sum', path: 'debito', filter: [{ path: 'mes', op: 'eq', value: { kind: 'Prompt', key: 'mes' } }] },
          { key: 'depois', kind: 'computed', expression: 'antes + noMes' },
        ],
      },
      shape: { kind: 'summary', groupBy: [{ dimension: 'conta' }], values: ['antes', 'noMes', 'depois'] },
      presentation: { prompts: [{ key: 'mes', path: 'mes', op: 'lte', ...prompt }] },
    });
    const porConta = (outcome: Awaited<ReturnType<typeof runReportQuery>>) => (outcome.ok
      ? Object.fromEntries(outcome.value.rows.map((row) => [String(row.keys[0].key), row.values]))
      : null);

    it('uma linha por conta com o saldo anterior, o movimento do mês e o saldo depois, da mesma leitura', async () => {
      const outcome = await runReportQuery({
        spec: saldoSpec(), context: context(), deps: rollupDeps(), rollups: reader(), prompts: { mes: '2026-04' },
      });

      expect(porConta(outcome)?.['1.1']).toMatchObject({ antes: 187300, noMes: 90000, depois: 277300 });
      expect(porConta(outcome)?.['2.1']).toMatchObject({ antes: 5 });
      expect(outcome.ok && outcome.value.complete).toBe(true);
    });

    it('o mesmo pedido pelo passo `run-report` — cujo evento é o da automação — dá o mesmo número', async () => {
      const doPasso: WorkflowContext = {
        ...context(),
        event: { id: 'ev', tenantId: 't1', name: 'record.saved', payload: { mes: '2026-03' }, timestamp: new Date() },
      };
      const outcome = await runReportQuery({
        spec: saldoSpec(), context: doPasso, deps: rollupDeps(), rollups: reader(), prompts: { mes: '2026-04' },
      });

      expect(porConta(outcome)?.['1.1']).toMatchObject({ antes: 187300, noMes: 90000 });
    });

    it('um `Event` no filtro da medida lê o PEDIDO em toda porta, e não o evento que disparou a automação', async () => {
      const comEvento: ReportSpec = {
        ...saldoSpec(),
        dataset: {
          ...saldoSpec().dataset,
          measures: [{ key: 'noMes', op: 'sum', path: 'debito', filter: [{ path: 'mes', op: 'eq', value: { kind: 'Event', path: 'mes' } }] }],
        },
        shape: { kind: 'summary', groupBy: [{ dimension: 'conta' }], values: ['noMes'] },
      };
      const doPasso: WorkflowContext = {
        ...context(),
        event: { id: 'ev', tenantId: 't1', name: 'record.saved', payload: { mes: '2026-03' }, timestamp: new Date() },
      };
      const outcome = await runReportQuery({
        spec: comEvento, context: doPasso, deps: rollupDeps(), rollups: reader(), prompts: { mes: '2026-04' },
      });

      expect(porConta(outcome)?.['1.1']).toMatchObject({ noMes: 90000 });
    });

    it('o filtro citado que não é obrigatório recusa o relatório — sem resposta, a medida somaria tudo', async () => {
      const outcome = await runReportQuery({
        spec: saldoSpec({}), context: context(), deps: rollupDeps(), rollups: reader(), prompts: { mes: '2026-04' },
      });

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.error).toBe('@core.reports/spec.invalid');
    });

    it('sem resposta, recusa pelo filtro obrigatório antes de somar', async () => {
      const outcome = await runReportQuery({
        spec: saldoSpec(), context: context(), deps: rollupDeps(), rollups: reader(), prompts: {},
      });

      expect(outcome).toMatchObject({ ok: false, error: '@core.reports/prompt.required.missing', errorParams: { keys: 'mes' } });
    });
  });

  it('com o preenchimento em curso, sai parcial e avisa', async () => {
    const outcome = await runReportQuery({ spec: rollupSpec, context: context(), deps: rollupDeps(), rollups: reader({ reconciled: {} }) });
    expect(outcome.ok && outcome.value.complete).toBe(false);
    expect(outcome.ok && outcome.issues.map((issue) => issue.error)).toContain('@core.reports/rollup.filling');
  });

  it('recusa o leitor que não vê todos os registros — o grupo somou o que a regra lhe esconde', async () => {
    const restrita = { ...linhasScreen, memberVisibility: { userFields: ['dono'] } };
    const leitor = { ...context(), reader: { uid: 'ana', permissions: ['linhas.read'] } };
    const outcome = await runReportQuery({ spec: rollupSpec, context: leitor, deps: rollupDeps(restrita), rollups: reader() });
    expect(outcome).toMatchObject({ ok: false, error: '@core.reports/rollup.restricted' });
    const supervisor = { ...context(), reader: { uid: 'bia', permissions: ['linhas.read', 'linhas.read-all'] } };
    expect((await runReportQuery({ spec: rollupSpec, context: supervisor, deps: rollupDeps(restrita), rollups: reader() })).ok).toBe(true);
  });

  it('recusa o rollup que a tela não declara mais, e o executor sem leitor de grupos', async () => {
    const gone = { ...rollupSpec, dataset: { ...rollupSpec.dataset, rollup: 'nenhum' } };
    expect(await runReportQuery({ spec: gone, context: context(), deps: rollupDeps(), rollups: reader() }))
      .toMatchObject({ ok: false, error: '@core.reports/rollup.missing' });
    expect(await runReportQuery({ spec: rollupSpec, context: context(), deps: rollupDeps() }))
      .toMatchObject({ ok: false, error: '@core.reports/rollup.unavailable' });
  });

  it('separado por raiz (#103), quem lê tudo vê uma linha por grupo declarado — as raízes somadas, sem o id delas', async () => {
    const porRaiz: RollupSpec = { ...porContaMes, byRoot: true };
    const separados = [
      { id: 'g1', keys: { conta: '1.1', mes: '2026-03', visibilityRoot: 'A' }, values: { debito: 100000, linhas: 2000 } },
      { id: 'g2', keys: { conta: '1.1', mes: '2026-03', visibilityRoot: 'B' }, values: { debito: 87300, linhas: 2200 } },
      { id: 'g3', keys: { conta: '1.1', mes: '2026-04', visibilityRoot: null }, values: { debito: 90000, linhas: 1800 } },
    ];
    const lista: ReportSpec = {
      ...rollupSpec,
      dataset: { ...rollupSpec.dataset, dimensions: [{ key: 'mes', path: 'mes' }, { key: 'valor', path: 'debito' }] },
      shape: { kind: 'tabular', columns: ['mes', 'valor'] },
    };
    const fake = {
      readGroups: async () => separados,
      readJobState: async () => readAggregateBackfillState({ status: 'done', reconciled: { 'por-conta-mes': rollupSignature(porRaiz) } }),
    };
    const outcome = await runReportQuery({
      spec: lista, context: context(), deps: rollupDeps({ ...linhasScreen, rollups: [porRaiz] }), rollups: fake,
    });
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) return;
    expect((outcome.value.records ?? []).map((record) => [record.mes, record.debito])).toEqual([['2026-03', 187300], ['2026-04', 90000]]);
    expect(JSON.stringify(outcome.value)).not.toContain('visibilityRoot');
  });

  it('contar as linhas é recusa: contaria grupos, não registros', async () => {
    const counting = { ...rollupSpec, dataset: { ...rollupSpec.dataset, measures: [{ key: 'n', op: 'count' as const }] }, shape: { ...rollupSpec.shape, values: ['n'] } } as ReportSpec;
    const outcome = await runReportQuery({ spec: counting, context: context(), deps: rollupDeps(), rollups: reader() });
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.issues?.map((issue) => issue.error)).toContain('@core.reports/rollup.measure-count');
  });
});

describe('runReportQuery — o rollup separado por raiz, numa tela que herda (#103)', () => {
  const empresas: SchemaScreen = {
    id: 'empresas',
    titleSingular: 'Empresa',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'fiscal', label: 'Fiscal', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
    ],
    memberVisibility: { userFields: ['fiscal'], container: true },
  };
  const livro: RollupSpec = {
    name: 'livro',
    groupBy: ['empresa', 'mes'],
    measures: [{ key: 'receita', op: 'sum', field: 'receita' }],
    byRoot: true,
  };
  const itens: SchemaScreen = {
    id: 'itens',
    titleSingular: 'Item',
    titleFieldKey: 'empresa',
    fields: [
      { key: 'empresa', label: 'Empresa', type: 'reference', refEntity: 'empresas', required: false, order: 0, origin: 'design' },
      { key: 'mes', label: 'Mês', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'receita', label: 'Receita', type: 'currency', required: false, order: 2, origin: 'design' },
    ],
    memberVisibility: { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' },
    rollups: [livro],
  };
  // Ana é a fiscal de A e B; Bruno, de C; ninguém é de D.
  const raizes: WorkflowQueryRow[] = [
    { id: 'A', data: { nome: 'A', fiscal: 'ana' } },
    { id: 'B', data: { nome: 'B', fiscal: 'ana' } },
    { id: 'C', data: { nome: 'C', fiscal: 'bruno' } },
    { id: 'D', data: { nome: 'D' } },
  ];
  const grupos = ['A', 'B', 'C', 'D'].map((raiz, index) => ({
    id: `g${raiz}`, keys: { empresa: raiz, mes: '2026-07', visibilityRoot: raiz }, values: { receita: (index + 1) * 100 },
  }));
  const leitor = () => {
    const reads: ReadonlyArray<{ path: string; value: unknown; op?: string }>[] = [];
    return {
      reads,
      readGroups: async (_t: string, query: { filters: ReadonlyArray<{ path: string; value: unknown; op?: string }> }) => {
        reads.push(query.filters);
        return grupos.filter((group) => query.filters.every((filter) => {
          const key = (group.keys as Record<string, unknown>)[filter.path];
          return Array.isArray(filter.value) ? filter.value.includes(key) : key === filter.value;
        }));
      },
      readJobState: async () => readAggregateBackfillState({ status: 'done', reconciled: { livro: rollupSignature(livro) } }),
    };
  };
  const livroSpec = (where: NonNullable<ReportSpec['dataset']['where']> = []): ReportSpec => ({
    v: 1,
    dataset: {
      kind: 'rollup',
      table: 'itens',
      rollup: 'livro',
      where,
      dimensions: [{ key: 'empresa', path: 'empresa' }],
      measures: [{ key: 'receita', op: 'sum', path: 'receita' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'empresa' }], values: ['receita'], grandTotal: true },
  });
  const comoLeitor = (uid: string, extra: { permissions?: string[]; containers?: string[] } = {}) =>
    ({ ...context(), reader: { uid, permissions: ['itens.read', ...(extra.permissions ?? [])], ...(extra.containers ? { containers: extra.containers } : {}) } });
  const run = async (spec: ReportSpec, ctx: WorkflowContext, groups = leitor()) => {
    const outcome = await runReportQuery({
      spec,
      context: ctx,
      deps: { ...deps(raizes), screenProvider: fakeScreenProvider([empresas, itens]) },
      rollups: groups,
    });
    if (!outcome.ok) throw new Error(outcome.error);
    return {
      empresas: outcome.value.rows.map((row) => row.keys[0].key),
      total: outcome.value.totals?.values.receita,
      complete: outcome.value.complete,
      reads: groups.reads,
    };
  };

  it('quem é nomeado em A e B recebe os grupos de A e B — e o total soma só os dois', async () => {
    const result = await run(livroSpec(), comoLeitor('ana'));
    expect(result.empresas).toEqual(['A', 'B']);
    expect(result.total).toBe(300);
    expect(result.complete).toBe(true);
    expect(result.reads).toEqual([[{ path: 'visibilityRoot', value: ['A', 'B'], op: 'in' }]]);
  });

  it('pedir a raiz que não vê devolve zero linhas, não um erro que a revele', async () => {
    const pedeC = livroSpec([{ path: 'empresa', op: 'eq', value: { kind: 'Literal', value: 'C' } }]);
    const result = await run(pedeC, comoLeitor('ana'));
    expect(result.empresas).toEqual([]);
    expect(result.total ?? 0).toBe(0);
  });

  it('quem não é nomeado em raiz nenhuma não chega a ler grupo', async () => {
    const result = await run(livroSpec(), comoLeitor('zeca'));
    expect(result.empresas).toEqual([]);
    expect(result.reads).toEqual([]);
  });

  it('quem supervisiona lê todos os grupos, como antes; com teto de containers, só os dele', async () => {
    expect((await run(livroSpec(), comoLeitor('carla', { permissions: ['empresas.read-all'] }))).empresas).toEqual(['A', 'B', 'C', 'D']);
    expect((await run(livroSpec(), comoLeitor('carla', { permissions: ['empresas.read-all'], containers: ['D'] }))).empresas).toEqual(['D']);
    expect((await run(livroSpec(), comoLeitor('ana', { containers: ['B', 'C'] }))).empresas).toEqual(['B']);
  });

  it('a automação, sem leitor, segue lendo tudo', async () => {
    expect((await run(livroSpec(), context())).empresas).toEqual(['A', 'B', 'C', 'D']);
  });

  it('sem a separação — a tela que restringe por pessoa — segue recusado', async () => {
    const porPessoa = { ...itens, memberVisibility: { userFields: ['empresa'] }, rollups: [{ ...livro, byRoot: undefined }] };
    const outcome = await runReportQuery({
      spec: livroSpec(),
      context: comoLeitor('ana'),
      deps: { ...deps(raizes), screenProvider: fakeScreenProvider([empresas, porPessoa]) },
      rollups: leitor(),
    });
    expect(outcome).toMatchObject({ ok: false, error: '@core.reports/rollup.restricted' });
  });
});

describe('runReportQuery — com filtro, só a contagem vai ao banco (#84)', () => {
  // Pagos acima do teto: a varredura FILTRADA não alcança todos, e o total exato entra em jogo.
  const pagosDemais: WorkflowQueryRow[] = Array.from({ length: REPORT_MAX_SCAN + 300 }, (_, index) => ({
    id: `p${index}`,
    data: { situacao: 'pago', valor: 3, titulo: `t${index}` },
  }));
  class Banco extends FakeQueryRepository {
    aggregated: string[][] = [];
    async aggregateByEquality(_t: string, _c: string, _filters: WorkflowEqualityFilter[], measures: { key: string; op: string }[]) {
      this.aggregated.push(measures.map((measure) => measure.op));
      return { count: pagosDemais.length, values: Object.fromEntries(measures.map((measure) => [measure.key, pagosDemais.length])) };
    }
  }
  const filtrado = (measures: ReportSpec['dataset']['measures']): ReportSpec => ({
    v: 1,
    dataset: {
      table: 'lancamentos',
      where: [{ path: 'situacao', op: 'eq', value: { kind: 'Literal', value: 'pago' } }],
      dimensions: [{ key: 'titulo', path: 'titulo' }],
      measures,
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'titulo' }], values: (measures ?? []).map((measure) => measure.key) },
  });
  const run = async (spec: ReportSpec) => {
    const repo = new Banco(pagosDemais);
    const outcome = await runReportQuery({
      spec,
      context: context(),
      deps: { queryRepository: repo, fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([personsScreen, lancamentosScreen, processosScreen]) },
    });
    return { outcome, repo };
  };

  it('a soma filtrada não vai ao banco — pediria um índice que nenhum relatório declara — e o total segue parcial e dito', async () => {
    const { outcome, repo } = await run(filtrado([{ key: 'qtd', op: 'count' }, { key: 'total', op: 'sum', path: 'valor' }]));
    expect(repo.aggregated).toEqual([]);
    expect(outcome.ok && outcome.value.complete).toBe(false);
    expect(outcome.ok && outcome.value.totalsExact).toBeFalsy();
  });

  it('a contagem filtrada continua indo ao banco, e o total sai exato', async () => {
    const { outcome, repo } = await run(filtrado([{ key: 'qtd', op: 'count' }]));
    expect(repo.aggregated).toEqual([['count']]);
    expect(outcome.ok && outcome.value.totalsExact).toBe(true);
    expect(outcome.ok && outcome.value.totals?.values.qtd).toBe(REPORT_MAX_SCAN + 300);
  });
});

/**
 * O filtro respondido ESCOLHENDO um registro (#86). O seletor responde sempre com lista — `['id']`
 * mesmo com um só escolhido —, e a lista ficava em memória: o relatório varria o teto da coleção
 * inteira e voltava parcial, mesmo quando o registro escolhido tinha poucos filhos.
 */
describe('runReportQuery — o filtro respondido por registro desce ao banco (#86)', () => {
  const EMPRESAS = 10;
  const muitos: WorkflowQueryRow[] = Array.from({ length: 5000 }, (_, index) => ({
    id: `r${index}`,
    data: { titulo: `t${index}`, situacao: index % 2 === 0 ? 'pago' : 'aberto', valor: 2, clienteId: `c${index % EMPRESAS}` },
  }));
  const valueOf = (row: WorkflowQueryRow, filter: WorkflowEqualityFilter): boolean => {
    const value = row.data[filter.path];
    return filter.op === 'in' ? Array.isArray(filter.value) && filter.value.includes(value) : value === filter.value;
  };
  /** O banco de verdade: a varredura para no teto; a agregação conta todos os que atendem. */
  class Banco extends FakeQueryRepository {
    aggregated: WorkflowEqualityFilter[][] = [];
    async queryByEquality(tenantId: string, collection: string, filters: WorkflowEqualityFilter[], limit: number) {
      return (await super.queryByEquality(tenantId, collection, filters, limit)).slice(0, limit);
    }
    async aggregateByEquality(_t: string, _c: string, filters: WorkflowEqualityFilter[], measures: { key: string; op: string }[]) {
      this.aggregated.push(filters);
      const all = muitos.filter((row) => filters.every((filter) => valueOf(row, filter)));
      return { count: all.length, values: Object.fromEntries(measures.map((measure) => [measure.key, all.length])) };
    }
  }
  const porCliente = (prompt: { op: 'eq' | 'in'; path?: string }, measures: ReportSpec['dataset']['measures'] = [{ key: 'qtd', op: 'count' }]): ReportSpec => ({
    v: 1,
    dataset: {
      table: 'lancamentos',
      dimensions: [{ key: 'titulo', path: 'titulo' }],
      measures,
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'titulo' }], values: (measures ?? []).map((measure) => measure.key) },
    presentation: { prompts: [{ key: 'cliente', path: prompt.path ?? 'clienteId', op: prompt.op }] },
  });
  const run = async (spec: ReportSpec, prompts: Record<string, unknown>, rowsIn: WorkflowQueryRow[] = muitos) => {
    const repo = new Banco(rowsIn);
    const outcome = await runReportQuery({
      spec,
      context: context(),
      deps: { queryRepository: repo, fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([personsScreen, lancamentosScreen, processosScreen]) },
      prompts,
    });
    if (!outcome.ok) throw new Error(outcome.error);
    return { value: outcome.value, repo };
  };

  it('um registro escolhido vira igualdade: a varredura lê só os dele e o relatório sai completo', async () => {
    const { value, repo } = await run(porCliente({ op: 'eq' }), { cliente: ['c3'] });
    expect(repo.calls[0].filters).toEqual([{ path: 'clienteId', value: 'c3' }]);
    expect(value.complete).toBe(true);
    expect(value.totals?.values.qtd).toBe(500);
  });

  it('vários escolhidos viram `in`, sem repetidos, e o relatório sai completo quando cabem no teto', async () => {
    const { value, repo } = await run(porCliente({ op: 'in' }), { cliente: ['c1', 'c2', 'c1', 'c3'] });
    expect(repo.calls[0].filters).toEqual([{ path: 'clienteId', value: ['c1', 'c2', 'c3'], op: 'in' }]);
    expect(value.complete).toBe(true);
    expect(value.totals?.values.qtd).toBe(1500);
  });

  it('o `eq` com vários escolhidos lê como "qualquer um deles", e desce como `in`', async () => {
    const { repo } = await run(porCliente({ op: 'eq' }), { cliente: ['c1', 'c2'] });
    expect(repo.calls[0].filters).toEqual([{ path: 'clienteId', value: ['c1', 'c2'], op: 'in' }]);
  });

  it('acima do teto, a contagem exata continua vindo do banco — com o `in` que desceu', async () => {
    const { value, repo } = await run(porCliente({ op: 'in' }), { cliente: ['c0', 'c1', 'c2', 'c3', 'c4'] });
    expect(value.complete).toBe(false);
    expect(value.totalsExact).toBe(true);
    expect(value.totals?.values.qtd).toBe(2500);
    expect(repo.aggregated).toEqual([[{ path: 'clienteId', value: ['c0', 'c1', 'c2', 'c3', 'c4'], op: 'in' }]]);
  });

  it('a soma filtrada segue a regra da #84: sem total pelo banco, parcial e dita', async () => {
    const { value, repo } = await run(
      porCliente({ op: 'in' }, [{ key: 'total', op: 'sum', path: 'valor' }]),
      { cliente: ['c0', 'c1', 'c2', 'c3', 'c4'] },
    );
    expect(repo.aggregated).toEqual([]);
    expect(value.totalsExact).toBeFalsy();
  });

  it('mais de 30 escolhidos ficam em memória — o banco recusaria o `in` — e a resposta é a mesma', async () => {
    const ids = Array.from({ length: 31 }, (_, index) => `c${index}`);
    const poucos = muitos.slice(0, 40);
    const { value, repo } = await run(porCliente({ op: 'in' }), { cliente: ids }, poucos);
    expect(repo.calls[0].filters).toEqual([]);
    expect(value.totals?.values.qtd).toBe(40);
  });

  it('a lista com tipo diferente do que o campo guarda fica em memória, que compara com tolerância', async () => {
    const poucos = muitos.slice(0, 4);
    const texto = await run(porCliente({ op: 'eq', path: 'valor' }), { cliente: ['2'] }, poucos);
    expect(texto.repo.calls[0].filters).toEqual([]);
    expect(texto.value.totals?.values.qtd).toBe(4);

    const numero = await run(porCliente({ op: 'eq', path: 'valor' }), { cliente: [2] }, poucos);
    expect(numero.repo.calls[0].filters).toEqual([{ path: 'valor', value: 2 }]);
    expect(numero.value.totals?.values.qtd).toBe(4);
  });

  it('só um `in` desce por consulta — o Firestore multiplica as disjunções de dois —, e o outro é conferido em memória', async () => {
    const spec: ReportSpec = {
      ...porCliente({ op: 'in' }),
      presentation: {
        prompts: [
          { key: 'cliente', path: 'clienteId', op: 'in' },
          { key: 'situacao', path: 'situacao', op: 'in' },
        ],
      },
    };
    const { value, repo } = await run(spec, { cliente: ['c0', 'c1'], situacao: ['pago', 'cancelado'] });
    expect(repo.calls[0].filters).toEqual([{ path: 'clienteId', value: ['c0', 'c1'], op: 'in' }]);
    expect(value.totals?.values.qtd).toBe(500);
  });

  it('a referência de VÁRIOS continua em memória, mesmo com a lista de um', async () => {
    const processos: WorkflowQueryRow[] = [{ id: '1', data: { titulo: 'A', poloAtivoIds: ['c1', 'c2'] } }];
    const spec: ReportSpec = {
      v: 1,
      dataset: { table: 'processos', dimensions: [{ key: 'titulo', path: 'titulo' }], measures: [{ key: 'qtd', op: 'count' }] },
      shape: { kind: 'summary', groupBy: [{ dimension: 'titulo' }], values: ['qtd'] },
      presentation: { prompts: [{ key: 'polo', path: 'poloAtivoIds', op: 'eq' }] },
    };
    const { value, repo } = await run(spec, { polo: ['c2'] }, processos);
    expect(repo.calls[0].filters).toEqual([]);
    expect(value.totals?.values.qtd).toBe(1);
  });
});

describe('runReportQuery — o container de trabalho escolhido na barra do topo (#107)', () => {
  const empresas: SchemaScreen = {
    id: 'empresas',
    titleSingular: 'Empresa',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'fiscal', label: 'Fiscal', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
    ],
    memberVisibility: { userFields: ['fiscal'], container: true },
  };
  const livro: RollupSpec = {
    name: 'livro',
    groupBy: ['empresa', 'mes'],
    measures: [{ key: 'valor', op: 'sum', field: 'valor' }],
    byRoot: true,
  };
  const geral: RollupSpec = { name: 'geral', groupBy: ['mes'], measures: [{ key: 'valor', op: 'sum', field: 'valor' }] };
  const notas: SchemaScreen = {
    id: 'notas',
    titleSingular: 'Nota',
    titleFieldKey: 'mes',
    fields: [
      { key: 'empresa', label: 'Empresa', type: 'reference', refEntity: 'empresas', required: false, order: 0, origin: 'design' },
      { key: 'mes', label: 'Mês', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 2, origin: 'design' },
    ],
    memberVisibility: { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' },
    rollups: [livro, geral],
  };
  // Ana é a fiscal de A e B; Bruno, de C.
  const raizes: WorkflowQueryRow[] = [
    { id: 'A', data: { nome: 'A', fiscal: 'ana' } },
    { id: 'B', data: { nome: 'B', fiscal: 'ana' } },
    { id: 'C', data: { nome: 'C', fiscal: 'bruno' } },
  ];
  const nota = (id: string, empresa: string, valor: number): WorkflowQueryRow =>
    ({ id, data: { empresa, visibilityRoot: empresa, mes: '2026-07', valor } });
  const linhas = [nota('n1', 'A', 100), nota('n2', 'A', 50), nota('n3', 'B', 200), nota('n4', 'C', 400)];

  /** O banco por coleção, com a agregação que ele responde quando a varredura não alcança tudo. */
  class Banco implements IWorkflowQueryRepository {
    calls: { collection: string; filters: WorkflowEqualityFilter[] }[] = [];
    aggregated = 0;
    constructor(private readonly byCollection: Record<string, WorkflowQueryRow[]>) {}
    private matching(collection: string, filters: WorkflowEqualityFilter[]) {
      return (this.byCollection[collection] ?? []).filter((row) => filters.every((filter) => {
        const value = row.data[filter.path];
        if (filter.op === 'in') return Array.isArray(filter.value) && filter.value.includes(value);
        if (filter.op === 'array-contains') return Array.isArray(value) && value.includes(filter.value);
        return value === filter.value;
      }));
    }
    async queryByEquality(_t: string, collection: string, filters: WorkflowEqualityFilter[], limit: number) {
      this.calls.push({ collection, filters });
      return this.matching(collection, filters).slice(0, limit);
    }
    async aggregateByEquality(_t: string, collection: string, filters: WorkflowEqualityFilter[], measures: { key: string; op: string }[]) {
      this.aggregated += 1;
      const all = this.matching(collection, filters);
      return {
        count: all.length,
        values: Object.fromEntries(measures.map((measure) => [
          measure.key,
          measure.op === 'count' ? all.length : all.reduce((sum, row) => sum + Number(row.data.valor), 0),
        ])),
      };
    }
  }
  const total: ReportSpec = {
    v: 1,
    dataset: {
      table: 'notas',
      dimensions: [{ key: 'mes', path: 'mes' }],
      measures: [{ key: 'valor', op: 'sum', path: 'valor' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'mes' }], values: ['valor'], grandTotal: true },
  };
  const comoLeitor = (uid: string, permissions: string[] = []) =>
    ({ ...context(), reader: { uid, permissions: ['notas.read', 'lancamentos.read', ...permissions] } });
  const escolha = (ctx: WorkflowContext, id: string) =>
    ({ id, reader: { ...(ctx.reader as NonNullable<WorkflowContext['reader']>), containers: [id] } });
  const run = async (spec: ReportSpec, ctx: WorkflowContext, container?: string, notasRows = linhas, groups?: IRollupReader) => {
    const banco = new Banco({ empresas: raizes, notas: notasRows, lancamentos: rows });
    const outcome = await runReportQuery({
      spec,
      context: ctx,
      deps: { queryRepository: banco, fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([empresas, notas, lancamentosScreen, personsScreen]) },
      ...(groups ? { rollups: groups } : {}),
      ...(container ? { workingContainer: escolha(ctx, container) } : {}),
    });
    if (!outcome.ok) throw new Error(outcome.error);
    return { outcome, banco, total: outcome.value.totals?.values.valor ?? 0, container: outcome.container };
  };

  it('quem é nomeado em A e B, com A escolhido, soma só A — e a resposta diz que estreitou', async () => {
    const result = await run(total, comoLeitor('ana'), 'A');
    expect(result.total).toBe(150);
    expect(result.container).toBe('A');
  });

  it('com "todos os meus", o relatório é o de hoje', async () => {
    const result = await run(total, comoLeitor('ana'));
    expect(result.total).toBe(350);
    expect(result.container).toBeUndefined();
  });

  it('quem supervisiona, com A escolhido, soma só A — pela igualdade da raiz, não pela varredura restrita', async () => {
    const result = await run(total, comoLeitor('carla', ['empresas.read-all']), 'A');
    expect(result.total).toBe(150);
    expect(result.banco.calls.filter((call) => call.collection === 'notas').map((call) => call.filters))
      .toEqual([[{ path: 'visibilityRoot', value: 'A' }]]);
  });

  it('quem supervisiona, estreitado a um container maior que o teto, mantém a contagem exata do banco', async () => {
    // A soma com filtro pediria índice composto (#84): é a contagem que o banco responde com a igualdade.
    const contagem: ReportSpec = {
      ...total,
      dataset: { ...total.dataset, measures: [{ key: 'qtd', op: 'count' }] },
      shape: { kind: 'summary', groupBy: [{ dimension: 'mes' }], values: ['qtd'], grandTotal: true },
    };
    const grande = [
      ...Array.from({ length: REPORT_MAX_SCAN + 100 }, (_, index) => nota(`a${index}`, 'A', 1)),
      nota('b1', 'B', 1000),
    ];
    const result = await run(contagem, comoLeitor('carla', ['empresas.read-all']), 'A', grande);
    expect(result.outcome.ok && result.outcome.value.totalsExact).toBe(true);
    expect(result.outcome.ok && result.outcome.value.totals?.values.qtd).toBe(REPORT_MAX_SCAN + 100);
  });

  it('o container que a pessoa não vê, mandado à mão, não traz dado de container nenhum', async () => {
    const result = await run(total, comoLeitor('ana'), 'C');
    expect(result.total).toBe(0);
    expect(result.outcome.ok && result.outcome.value.rows).toEqual([]);
  });

  it('a porta estreitada lê o container inteiro, sem o recorte de quem a abre', async () => {
    const porta = context();
    const outcome = await runReportQuery({
      spec: total,
      context: porta,
      deps: { queryRepository: new Banco({ empresas: raizes, notas: linhas }), fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([empresas, notas]) },
      workingContainer: { id: 'C', reader: { uid: 'ana', permissions: ['*'], containers: ['C'] } },
    });
    expect(outcome.ok && outcome.value.totals?.values.valor).toBe(400);
    expect(outcome.ok && outcome.container).toBe('C');
  });

  it('a coleção que o container não governa não é estreitada, e a resposta não diz que foi', async () => {
    const result = await run(spec, comoLeitor('ana'), 'A');
    expect(new Set(result.outcome.ok ? result.outcome.value.rows.map((row) => row.values.total) : [])).toEqual(new Set([300, 50]));
    expect(result.container).toBeUndefined();
  });

  describe('o filtro que começa no container escolhido (#120)', () => {
    const porEmpresa: ReportSpec = {
      ...total,
      presentation: { prompts: [{ key: 'empresa', path: 'empresa', op: 'in', required: true, fromContainer: true }] },
    };
    /*
     * O leitor da escolha é o da pessoa, SEM estreitar: assim o número só sai recortado se o filtro for
     * respondido pelo container — o recorte da #107 não mascara o que se prova aqui.
     */
    const rodar = (spec: ReportSpec, options: { container?: string; prompts?: Record<string, unknown> } = {}) => {
      const ctx = comoLeitor('carla', ['empresas.read-all']);
      return runReportQuery({
        spec,
        context: ctx,
        deps: { queryRepository: new Banco({ empresas: raizes, notas: linhas }), fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([empresas, notas]) },
        ...(options.prompts ? { prompts: options.prompts } : {}),
        ...(options.container ? { workingContainer: { id: options.container, reader: ctx.reader as NonNullable<WorkflowContext['reader']> } } : {}),
      });
    };

    it('com container escolhido, o filtro obrigatório que ninguém mandou é respondido por ele', async () => {
      const outcome = await rodar(porEmpresa, { container: 'B' });
      expect(outcome.ok && outcome.value.totals?.values.valor).toBe(200);
    });

    it('a resposta enviada vence o container', async () => {
      const outcome = await rodar(porEmpresa, { container: 'B', prompts: { empresa: ['A'] } });
      expect(outcome.ok && outcome.value.totals?.values.valor).toBe(150);
    });

    it('com "todos os meus", o obrigatório continua recusando — o relatório por raiz não soma todas', async () => {
      const outcome = await rodar(porEmpresa);
      expect(outcome.ok).toBe(false);
      expect(!outcome.ok && outcome.error).toBe('@core.reports/prompt.required.missing');
    });

    it('sem container, vale o padrão do autor', async () => {
      const comPadrao: ReportSpec = {
        ...porEmpresa,
        presentation: { prompts: [{ ...porEmpresa.presentation!.prompts![0], default: { kind: 'Literal', value: ['C'] } }] },
      };
      expect(await rodar(comPadrao).then((outcome) => outcome.ok && outcome.value.totals?.values.valor)).toBe(400);
      expect(await rodar(comPadrao, { container: 'A' }).then((outcome) => outcome.ok && outcome.value.totals?.values.valor)).toBe(150);
    });

    it('o fromContainer num campo que não aponta a tela de container não recebe o id — o relatório não zera', async () => {
      const malApontado: ReportSpec = {
        ...total,
        presentation: { prompts: [{ key: 'mes', path: 'mes', op: 'eq', fromContainer: true }] },
      };
      const outcome = await rodar(malApontado, { container: 'B' });
      expect(outcome.ok && outcome.value.totals?.values.valor).toBe(750);
    });

    it('o filtro sem fromContainer não é tocado pelo container', async () => {
      const semLigacao: ReportSpec = {
        ...total,
        presentation: { prompts: [{ key: 'empresa', path: 'empresa', op: 'in' }] },
      };
      const outcome = await rodar(semLigacao, { container: 'B' });
      expect(outcome.ok && outcome.value.totals?.values.valor).toBe(750);
    });
  });

  describe('o rollup', () => {
    const grupos = [
      { id: 'gA', keys: { empresa: 'A', mes: '2026-07', visibilityRoot: 'A' }, values: { valor: 150 } },
      { id: 'gB', keys: { empresa: 'B', mes: '2026-07', visibilityRoot: 'B' }, values: { valor: 200 } },
      { id: 'gC', keys: { empresa: 'C', mes: '2026-07', visibilityRoot: 'C' }, values: { valor: 400 } },
      { id: 'gT', keys: { mes: '2026-07' }, values: { valor: 750 } },
    ];
    const leitor = (name: string, signature: RollupSpec): IRollupReader => ({
      readGroups: async (_t: string, query: { filters: ReadonlyArray<{ path: string; value: unknown; op?: string }> }) =>
        grupos.filter((group) => (name === 'livro' ? group.id !== 'gT' : group.id === 'gT') && query.filters.every((filter) => {
          const key = (group.keys as Record<string, unknown>)[filter.path];
          return Array.isArray(filter.value) ? filter.value.includes(key) : key === filter.value;
        })),
      readJobState: async () => readAggregateBackfillState({ status: 'done', reconciled: { [name]: rollupSignature(signature) } }),
    } as unknown as IRollupReader);
    const rollupSpec = (rollup: string): ReportSpec => ({
      v: 1,
      dataset: { kind: 'rollup', table: 'notas', rollup, dimensions: [{ key: 'mes', path: 'mes' }], measures: [{ key: 'valor', op: 'sum', path: 'valor' }] },
      shape: { kind: 'summary', groupBy: [{ dimension: 'mes' }], values: ['valor'], grandTotal: true },
    });

    it('separado por raiz, entrega só os grupos do container escolhido', async () => {
      const result = await run(rollupSpec('livro'), comoLeitor('carla', ['empresas.read-all']), 'B', linhas, leitor('livro', livro));
      expect(result.total).toBe(200);
      expect(result.container).toBe('B');
    });

    it('sem a separação, quem supervisiona recebe o total inteiro, dito como não estreitado — nunca um erro', async () => {
      const result = await run(rollupSpec('geral'), comoLeitor('carla', ['empresas.read-all']), 'B', linhas, leitor('geral', geral));
      expect(result.total).toBe(750);
      expect(result.container).toBeUndefined();
    });
  });
});

describe('runReportQuery — a dimensão em árvore (#127)', () => {
  const contas: SchemaScreen = {
    id: 'contas',
    titleSingular: 'Conta',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'mae', label: 'Conta-mãe', type: 'reference', refEntity: 'contas', required: false, order: 1, origin: 'design' },
      { key: 'dono', label: 'Dono', type: 'reference', refEntity: 'members', required: false, order: 2, origin: 'design' },
    ],
  };
  const partidas: SchemaScreen = {
    id: 'partidas',
    titleSingular: 'Partida',
    titleFieldKey: 'historico',
    fields: [
      { key: 'historico', label: 'Histórico', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'conta', label: 'Conta', type: 'reference', refEntity: 'contas', required: false, order: 1, origin: 'design' },
      { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 2, origin: 'design' },
    ],
  };
  const arvore: ReportSpec = {
    v: 1,
    dataset: {
      table: 'partidas',
      dimensions: [{ key: 'conta', path: 'conta', tree: { parentField: 'mae' } }],
      measures: [{ key: 'total', op: 'sum', path: 'valor' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'conta' }], values: ['total'] },
  };

  /** Cada coleção com as linhas dela: a árvore é lida da tela dos nós, e as partidas da tela do relatório. */
  class PorColecao extends FakeQueryRepository {
    reads: { collection: string; fields?: readonly string[] }[] = [];
    constructor(private readonly byCollection: Record<string, WorkflowQueryRow[]>) {
      super([]);
    }
    override async queryByEquality(
      _tenantId: string,
      collection: string,
      _filters: WorkflowEqualityFilter[],
      limit: number,
      _page?: unknown,
      fields?: readonly string[],
    ): Promise<WorkflowQueryRow[]> {
      this.reads.push({ collection, fields });
      return (this.byCollection[collection] ?? []).slice(0, limit);
    }
  }

  const nos: WorkflowQueryRow[] = [
    { id: '1', data: { nome: 'Ativo', mae: null } },
    { id: '1.1', data: { nome: 'Circulante', mae: '1' } },
    { id: '1.1.1', data: { nome: 'Caixa', mae: '1.1' } },
  ];
  const lancadas: WorkflowQueryRow[] = [
    { id: 'p1', data: { conta: '1.1.1', valor: 100 } },
    { id: 'p2', data: { conta: '1.1', valor: 5 } },
  ];
  const depsArvore = (contasRows: WorkflowQueryRow[], screen: SchemaScreen = contas) => {
    const queryRepository = new PorColecao({ contas: contasRows, partidas: lancadas });
    return { queryRepository, fetcher: new FakeFetcher(), screenProvider: fakeScreenProvider([screen, partidas]) };
  };

  it('lê os nós uma vez, só o pai e o título, e soma cada ramo', async () => {
    const used = depsArvore(nos);
    const outcome = await runReportQuery({ spec: arvore, context: context(), deps: used });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.rows.map((row) => `${row.level}:${row.keys[0].label}:${row.values.total}`)).toEqual([
      '0:Ativo:105', '1:Circulante:105', '2:@core.reports/tree.direct:5', '2:Caixa:100',
    ]);
    expect(used.queryRepository.reads.filter((read) => read.collection === 'contas')).toEqual([{ collection: 'contas', fields: ['mae', 'nome'] }]);
  });

  it('recusa o ciclo, dizendo o nó', async () => {
    const volta = [{ id: '1', data: { nome: 'Ativo', mae: '1.1' } }, { id: '1.1', data: { nome: 'Circulante', mae: '1' } }];
    const outcome = await runReportQuery({ spec: arvore, context: context(), deps: depsArvore(volta) });
    expect(outcome).toMatchObject({ ok: false, error: '@core.reports/tree.cycle', errorParams: { key: 'conta' } });
  });

  it('recusa a árvore acima do teto, em vez de cortá-la', async () => {
    const muitos = Array.from({ length: 2001 }, (_, index) => ({ id: `n${index}`, data: { nome: `N${index}`, mae: null } }));
    const outcome = await runReportQuery({ spec: arvore, context: context(), deps: depsArvore(muitos) });
    expect(outcome).toMatchObject({ ok: false, error: '@core.reports/tree.too-large', errorParams: { max: '2000' } });
  });

  it('recusa quem vê só parte da tela dos nós', async () => {
    const restrita = { ...contas, memberVisibility: { userFields: ['dono'] } };
    const outcome = await runReportQuery({
      spec: arvore,
      context: { ...context(), reader: { uid: 'ana', permissions: ['contas.read', 'partidas.read'] } },
      deps: depsArvore(nos, restrita),
    });
    expect(outcome).toMatchObject({ ok: false, error: '@core.reports/tree.restricted', errorParams: { collection: 'contas' } });
  });
});

/**
 * A árvore sobre uma tela que HERDA de uma raiz (#138): o plano de contas de cada empresa. Quem vê só algumas
 * empresas lê a árvore delas — ali a árvore mora dentro da raiz —, e o teto conta os nós dessas raízes.
 */
describe('runReportQuery — a árvore lida pelas raízes que o leitor vê (#138)', () => {
  const herda = { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' };
  const empresas: SchemaScreen = {
    id: 'empresas',
    titleSingular: 'Empresa',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'fiscal', label: 'Fiscal', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
    ],
    memberVisibility: { userFields: ['fiscal'], container: true },
  };
  const contas: SchemaScreen = {
    id: 'contas',
    titleSingular: 'Conta',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'empresa', label: 'Empresa', type: 'reference', refEntity: 'empresas', required: false, order: 1, origin: 'design' },
      { key: 'mae', label: 'Conta-mãe', type: 'reference', refEntity: 'contas', required: false, order: 2, origin: 'design' },
    ],
    memberVisibility: herda,
  };
  const partidas: SchemaScreen = {
    id: 'partidas',
    titleSingular: 'Partida',
    titleFieldKey: 'historico',
    fields: [
      { key: 'historico', label: 'Histórico', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'empresa', label: 'Empresa', type: 'reference', refEntity: 'empresas', required: false, order: 1, origin: 'design' },
      { key: 'conta', label: 'Conta', type: 'reference', refEntity: 'contas', required: false, order: 2, origin: 'design' },
      { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 3, origin: 'design' },
    ],
    memberVisibility: herda,
  };
  const arvore: ReportSpec = {
    v: 1,
    dataset: {
      table: 'partidas',
      dimensions: [{ key: 'conta', path: 'conta', tree: { parentField: 'mae' } }],
      measures: [{ key: 'total', op: 'sum', path: 'valor' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'conta' }], values: ['total'] },
  };

  // Ana é a fiscal de A; Bruno, de B.
  const raizes: WorkflowQueryRow[] = [
    { id: 'A', data: { nome: 'A', fiscal: 'ana' } },
    { id: 'B', data: { nome: 'B', fiscal: 'bruno' } },
  ];
  const conta = (id: string, nome: string, empresa: string, mae: string | null): WorkflowQueryRow =>
    ({ id, data: { nome, empresa, visibilityRoot: empresa, mae } });
  const planoA = [conta('a1', 'Ativo A', 'A', null), conta('a11', 'Caixa A', 'A', 'a1')];
  const planoB = [conta('b1', 'Ativo B', 'B', null), conta('b11', 'Caixa B', 'B', 'b1')];
  const lancadas: WorkflowQueryRow[] = [
    { id: 'p1', data: { empresa: 'A', visibilityRoot: 'A', conta: 'a11', valor: 100 } },
    { id: 'p2', data: { empresa: 'B', visibilityRoot: 'B', conta: 'b11', valor: 7 } },
  ];

  class Banco implements IWorkflowQueryRepository {
    calls: { collection: string; filters: WorkflowEqualityFilter[] }[] = [];
    constructor(private readonly byCollection: Record<string, WorkflowQueryRow[]>) {}
    async queryByEquality(_t: string, collection: string, filters: WorkflowEqualityFilter[], limit: number) {
      this.calls.push({ collection, filters });
      return (this.byCollection[collection] ?? []).filter((row) => filters.every((filter) => {
        const value = row.data[filter.path];
        if (filter.op === 'in') return Array.isArray(filter.value) && filter.value.includes(value);
        if (filter.op === 'array-contains') return Array.isArray(value) && value.includes(filter.value);
        return value === filter.value;
      })).slice(0, limit);
    }
  }

  const run = async (
    ctx: WorkflowContext,
    nos: WorkflowQueryRow[],
    options: { container?: string; existentes?: Record<string, Record<string, unknown>> } = {},
  ) => {
    const banco = new Banco({ empresas: raizes, contas: nos, partidas: lancadas });
    const outcome = await runReportQuery({
      spec: arvore,
      context: ctx,
      deps: { queryRepository: banco, fetcher: new FakeFetcher(options.existentes), screenProvider: fakeScreenProvider([empresas, contas, partidas]) },
      ...(options.container
        ? { workingContainer: { id: options.container, reader: { ...(ctx.reader as NonNullable<WorkflowContext['reader']>), containers: [options.container] } } }
        : {}),
    });
    return { outcome, banco };
  };
  const comoLeitor = (uid: string, permissions: string[] = []) =>
    ({ ...context(), reader: { uid, permissions: ['partidas.read', 'contas.read', ...permissions] } });
  const linhas = (outcome: Awaited<ReturnType<typeof runReportQuery>>) =>
    (outcome.ok ? outcome.value.rows.map((row) => `${row.level}:${row.keys[0].label}:${row.values.total}`) : [outcome.error]);

  it('quem vê só a empresa A abre a árvore de A, lida só nas raízes que vê', async () => {
    const { outcome, banco } = await run(comoLeitor('ana'), [...planoA, ...planoB]);
    expect(linhas(outcome)).toEqual(['0:Ativo A:100', '1:Caixa A:100']);
    expect(banco.calls.filter((call) => call.collection === 'contas').map((call) => call.filters))
      .toEqual([[{ path: 'visibilityRoot', value: ['A'], op: 'in' }]]);
  });

  it('o teto conta os nós das raízes que o leitor vê: o plano grande de B não fecha o relatório de A', async () => {
    const grandeB = Array.from({ length: 2001 }, (_, index) => conta(`bn${index}`, `B${index}`, 'B', null));
    const ana = await run(comoLeitor('ana'), [...planoA, ...grandeB]);
    expect(linhas(ana.outcome)).toEqual(['0:Ativo A:100', '1:Caixa A:100']);

    // Quem lê a coleção inteira continua lendo a árvore inteira — e continua recusado acima do teto.
    const dono = await run(context(), [...planoA, ...grandeB]);
    expect(dono.outcome).toMatchObject({ ok: false, error: '@core.reports/tree.too-large' });
  });

  it('recusa, nomeando o nó, quando o pai dele existe em outra raiz — o ramo sairia de baixo do ancestral', async () => {
    const cruzada = [...planoA, conta('a12', 'Banco A', 'A', 'b1'), ...planoB];
    const { outcome } = await run(comoLeitor('ana'), cruzada, { existentes: { b1: { nome: 'Ativo B' } } });
    expect(outcome).toMatchObject({
      ok: false,
      error: '@core.reports/tree.parent-outside',
      errorParams: { collection: 'contas', node: 'Banco A' },
    });
  });

  it('o pai que não existe mais não recusa: o nó vira topo, como na leitura inteira', async () => {
    const orfa = [...planoA, conta('a12', 'Banco A', 'A', 'apagada')];
    const { outcome } = await run(comoLeitor('ana'), orfa);
    expect(outcome.ok).toBe(true);
  });

  it('quem supervisiona, estreitado a uma empresa pela barra do topo, lê a árvore dela', async () => {
    const { outcome } = await run(comoLeitor('carla', ['empresas.read-all']), [...planoA, ...planoB], { container: 'B' });
    expect(linhas(outcome)).toEqual(['0:Ativo B:7', '1:Caixa B:7']);
  });
});

describe('runReportQuery — o rollup lido em páginas (#126, fase 2a)', () => {
  const porProdutoMes: RollupSpec = {
    name: 'por-produto-mes',
    groupBy: ['produto', 'mes'],
    measures: [{ key: 'entrada', op: 'sum', field: 'entrada' }],
  };
  const movimentos: SchemaScreen = {
    id: 'movimentos',
    titleSingular: 'Movimento',
    titleFieldKey: 'produto',
    fields: [
      { key: 'produto', label: 'Produto', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'mes', label: 'Mês', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'entrada', label: 'Entrada', type: 'number', required: false, order: 2, origin: 'design' },
    ],
    rollups: [porProdutoMes],
  };
  const total = (where: NonNullable<ReportSpec['dataset']['where']> = [], rollup: RollupSpec = porProdutoMes): ReportSpec => ({
    v: 1,
    dataset: {
      kind: 'rollup', table: 'movimentos', rollup: rollup.name, where,
      dimensions: [{ key: 'mes', path: 'mes' }],
      measures: [{ key: 'entrada', op: 'sum', path: 'entrada' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'mes' }], values: ['entrada'], grandTotal: true },
  });
  const pad = (n: number): string => String(n).padStart(6, '0');

  /** O banco de verdade: a ordem do id, o cursor depois dele e o limite de cada página. */
  const paginado = (grupos: { id: string; keys: Record<string, unknown>; values: Record<string, unknown> }[], rollup: RollupSpec = porProdutoMes) => {
    const ordered = [...grupos].sort((a, b) => a.id.localeCompare(b.id));
    const pages: { afterId: string | null; limit: number; returned: number }[] = [];
    const reader: IRollupReader = {
      readGroups: async (_t, query) => {
        const start = query.afterId ? ordered.findIndex((group) => group.id === query.afterId) + 1 : 0;
        const page = ordered.slice(start, start + query.limit);
        pages.push({ afterId: query.afterId ?? null, limit: query.limit, returned: page.length });
        return page;
      },
      readJobState: async () => readAggregateBackfillState({ status: 'done', reconciled: { [rollup.name]: rollupSignature(rollup) } }),
    };
    return { reader, pages };
  };
  const deps = () => ({
    queryRepository: new FakeQueryRepository([]),
    fetcher: new FakeFetcher(),
    screenProvider: fakeScreenProvider([movimentos]),
  });

  it('lê página a página até o fim e soma tudo — acima do teto antigo de 5.000', async () => {
    const grupos = Array.from({ length: 7500 }, (_, index) => ({
      id: `g${pad(index)}`, keys: { produto: `p${index}`, mes: index % 2 === 0 ? '2026-03' : '2026-04' }, values: { entrada: 2 },
    }));
    const { reader, pages } = paginado(grupos);
    const outcome = await runReportQuery({ spec: total(), context: context(), deps: deps(), rollups: reader });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals?.values.entrada).toBe(15000);
    expect(outcome.value.complete).toBe(true);
    expect(pages.map((page) => page.returned)).toEqual([1000, 1000, 1000, 1000, 1000, 1000, 1000, 500]);
    expect(pages[1].afterId).toBe(`g${pad(999)}`);
  });

  it('acima do teto, para de ler, soma o que leu e diz que é parcial', async () => {
    const grupos = Array.from({ length: REPORT_ROLLUP_MAX_GROUPS + 10 }, (_, index) => ({
      id: `g${pad(index)}`, keys: { produto: `p${index}`, mes: '2026-03' }, values: { entrada: 1 },
    }));
    const { reader, pages } = paginado(grupos);
    const outcome = await runReportQuery({ spec: total(), context: context(), deps: deps(), rollups: reader });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals?.values.entrada).toBe(REPORT_ROLLUP_MAX_GROUPS);
    expect(outcome.value.complete).toBe(false);
    expect(pages.reduce((sum, page) => sum + page.returned, 0)).toBeLessThanOrEqual(REPORT_ROLLUP_MAX_GROUPS + 1);
  });

  it('exatamente no teto, uma página a mais confirma que acabou: completo', async () => {
    const grupos = Array.from({ length: REPORT_ROLLUP_MAX_GROUPS }, (_, index) => ({
      id: `g${pad(index)}`, keys: { produto: `p${index}`, mes: '2026-03' }, values: { entrada: 1 },
    }));
    const { reader } = paginado(grupos);
    const outcome = await runReportQuery({ spec: total(), context: context(), deps: deps(), rollups: reader });
    expect(outcome.ok && outcome.value.complete).toBe(true);
  });

  it('o filtro que não desce ao banco é aplicado em cada página', async () => {
    const grupos = Array.from({ length: 2500 }, (_, index) => ({
      id: `g${pad(index)}`, keys: { produto: `p${index}`, mes: index < 1200 ? '2026-03' : '2026-05' }, values: { entrada: 1 },
    }));
    const { reader } = paginado(grupos);
    const spec = total([{ path: 'mes', op: 'lte', value: { kind: 'Literal', value: '2026-04' } }]);
    const outcome = await runReportQuery({ spec, context: context(), deps: deps(), rollups: reader });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals?.values.entrada).toBe(1200);
  });

  it('separado por raiz, as raízes do mesmo grupo juntam mesmo em páginas diferentes — e o filtro vê a soma', async () => {
    const porRaiz: RollupSpec = { ...porProdutoMes, byRoot: true };
    const grupos = [
      ...Array.from({ length: 1500 }, (_, index) => ({
        id: `g${pad(index)}`, keys: { produto: `p${index}`, mes: '2026-03', visibilityRoot: 'A' }, values: { entrada: 1 },
      })),
      // A mesma chave do primeiro grupo, noutra raiz, numa página adiante.
      { id: 'z-root-b', keys: { produto: 'p0', mes: '2026-03', visibilityRoot: 'B' }, values: { entrada: 9 } },
    ];
    const { reader } = paginado(grupos, porRaiz);
    const screen = { ...movimentos, rollups: [porRaiz] };
    const spec = total([{ path: 'entrada', op: 'gte', value: { kind: 'Literal', value: 10 } }], porRaiz);
    const outcome = await runReportQuery({
      spec, context: context(), deps: { ...deps(), screenProvider: fakeScreenProvider([screen]) }, rollups: reader,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    // Só p0 soma 10 (1 + 9): a parcela de cada raiz, sozinha, não passaria no filtro.
    expect(outcome.value.totals?.values.entrada).toBe(10);
    expect(outcome.value.totals?.count).toBe(1);
  });
});

/**
 * "Os meus" (#164): o filtro respondido por QUEM OLHA é um `default` por expressão, e não propriedade
 * própria. A issue pedia um `fromViewer`; o servidor já resolvia `actor.id` no `default`, e a junção pelo
 * pai (#128) já levava o caminho através do cadastro que carrega o membro. Estes testes guardam a receita
 * que o guia de autoria ensina — se um dia ela deixar de valer, o número do celular volta a ser o do
 * escritório inteiro, sem erro nenhum.
 */
describe('runReportQuery — o filtro respondido por quem olha (#164)', () => {
  const pessoas: SchemaScreen = {
    id: 'pessoas',
    titleSingular: 'Pessoa',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'membroId', label: 'Membro', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
    ],
  };
  const prazos: SchemaScreen = {
    id: 'prazos',
    titleSingular: 'Prazo',
    titleFieldKey: 'titulo',
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', required: false, order: 0, origin: 'design' },
      { key: 'situacao', label: 'Situação', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'responsavelId', label: 'Responsável', type: 'reference', refEntity: 'pessoas', required: false, order: 2, origin: 'design' },
      { key: 'donoId', label: 'Dono', type: 'reference', refEntity: 'members', required: false, order: 3, origin: 'design' },
    ],
  };
  const cadastro: Record<string, Record<string, unknown>> = {
    p1: { nome: 'Ana', membroId: 'ana' },
    p2: { nome: 'Bia', membroId: 'bia' },
  };
  const linhas: WorkflowQueryRow[] = [
    { id: 'd1', data: { titulo: 'a', situacao: 'pendente', responsavelId: 'p1', donoId: 'ana' } },
    { id: 'd2', data: { titulo: 'b', situacao: 'pendente', responsavelId: 'p2', donoId: 'bia' } },
    { id: 'd3', data: { titulo: 'c', situacao: 'pendente', responsavelId: 'p1', donoId: 'bia' } },
  ];
  const depsDe = () => ({
    queryRepository: new FakeQueryRepository(linhas, {
      pessoas: Object.entries(cadastro).map(([id, data]) => ({ id, data })),
    }),
    fetcher: new FakeFetcher(cadastro),
    screenProvider: fakeScreenProvider([pessoas, prazos]),
  });
  const meus = (path: string): ReportSpec => ({
    v: 1,
    dataset: {
      table: 'prazos',
      dimensions: [{ key: 'situacao', path: 'situacao' }],
      measures: [{ key: 'n', op: 'count' }],
    },
    shape: { kind: 'summary', groupBy: [{ dimension: 'situacao' }], values: ['n'] },
    presentation: {
      prompts: [{ key: 'meus', path, op: 'eq', required: true, default: { kind: 'Expression', expression: 'actor.id' } }],
    },
  });
  const semAtor = (): WorkflowContext => ({ ...context(), actor: undefined });

  it('pela referência direta a members, conta só os de quem olha — e a pergunta desce ao banco', async () => {
    const d = depsDe();
    const outcome = await runReportQuery({ spec: meus('donoId'), context: context(), deps: d });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals?.values.n).toBe(1);
    expect((d.queryRepository as FakeQueryRepository).calls[0].filters).toEqual([{ path: 'donoId', value: 'ana' }]);
  });

  it('pelo cadastro que carrega o membro, acha primeiro o registro de quem olha e lê só as linhas dele', async () => {
    const d = depsDe();
    const outcome = await runReportQuery({ spec: meus('responsavelId.membroId'), context: context(), deps: d });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals?.values.n).toBe(2);
    const calls = (d.queryRepository as FakeQueryRepository).calls;
    expect(calls[0]).toMatchObject({ collection: 'pessoas', filters: [{ path: 'membroId', value: 'ana' }] });
    expect(calls[1].filters).toEqual([{ path: 'responsavelId', op: 'in', value: ['p1'] }]);
  });

  it('a resposta enviada vence quem olha: o leitor ainda pode perguntar pelos de outra pessoa', async () => {
    const outcome = await runReportQuery({
      spec: meus('donoId'), prompts: { meus: 'bia' }, context: context(), deps: depsDe(),
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.totals?.values.n).toBe(2);
  });

  it('sem pessoa (passo disparado por gatilho), o obrigatório recusa em vez de contar os de todos', async () => {
    for (const path of ['donoId', 'responsavelId.membroId']) {
      const outcome = await runReportQuery({ spec: meus(path), context: semAtor(), deps: depsDe() });
      expect(outcome).toMatchObject({ ok: false, error: '@core.reports/prompt.required.missing', errorParams: { keys: 'meus' } });
    }
  });
});
