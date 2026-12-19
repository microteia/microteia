// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { setNavigationIntent } from '../../../infrastructure/navigation/navigationIntent';
import type { EntityRecord, ScreenDefinition } from '../../../domain/entities';
import { WorkingContainerContext } from '../../../stores/useWorkingContainer';

const state: {
  definition: ScreenDefinition | null;
  records: EntityRecord[];
  /** Outras telas do escritório — a do pai, quando o assunto é a trava dele. */
  others: ScreenDefinition[];
  /** Registros já conhecidos de OUTRAS coleções (o pai lido por `ensureRecords`). */
  known: Record<string, EntityRecord[]>;
} = {
  definition: null,
  records: [],
  others: [],
  known: {},
};

vi.mock('styled-components', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('../../../stores/useScreenDefinitions', () => ({
  useScreenDefinitions: () => ({
    definitions: state.definition ? [state.definition] : [],
    dynamicScreens: state.definition ? [state.definition] : [],
    getDefinition: (id: string) => (state.definition?.id === id ? state.definition : state.others.find((one) => one.id === id)),
    isLoading: false,
  }),
}));
const ensureRecordsStub = vi.fn();
const loadedStub: ReadonlySet<string> = new Set(['deadlines']);
const demandStub = vi.fn(() => () => undefined);
const watchQueryStub = vi.fn<(spec: unknown) => () => void>(() => () => undefined);
const searchStub = vi.fn<(collection: string, text: string, limit: number) => Promise<EntityRecord[]>>(async () => []);
vi.mock('../../../stores/useRecords', () => ({
  useRecords: () => ({
    recordsByCollection: { deadlines: state.records },
    knownRecordsByCollection: { ...state.known, deadlines: state.records },
    loadedCollections: loadedStub,
    demand: demandStub,
    watchQuery: watchQueryStub,
    // Toda consulta devolve os registros do estado: o recorte é do servidor, e aqui o que se prova é
    // o que a listagem faz com o que volta.
    queryResults: new Proxy({}, { get: () => state.records }),
    allRecords: state.records,
    ensureRecords: ensureRecordsStub,
    searchRecords: searchStub,
    isLoading: false,
    createRecord: vi.fn(),
    newRecordId: vi.fn(),
    updateRecord: vi.fn(),
    deleteRecord: vi.fn(),
  }),
}));
const abertas: string[] = [];
vi.mock('../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: (key: string) => abertas.push(key) }) }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => ({ members: [] }) }));
vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => ({ recordRepository: { getById: vi.fn() } }) }));
// `granted: null` é "pode tudo", que é o que quase todo teste daqui pressupõe; a lista fecha o cerco
// só onde a permissão É o assunto.
const auth = { effectivePermissions: [] as string[], granted: null as string[] | null };
vi.mock('../../../stores/useAuthorization', () => ({
  useAuthorization: () => ({
    can: (permission: string) => auth.granted === null || auth.granted.includes(permission),
    canAny: () => true,
    canAll: () => true,
    explicitPermissions: [],
    effectivePermissions: auth.effectivePermissions,
  }),
}));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify: vi.fn() }) }));
const actionStore: { actions: Record<string, unknown>[] } = { actions: [] };
vi.mock('../../../stores/useActions', () => ({
  useActions: () => ({
    getActionsByIds: (ids: string[]) =>
      ids.map((id) => actionStore.actions.find((a) => (a as { id: string }).id === id)).filter(Boolean),
    runAction: vi.fn(),
  }),
}));
vi.mock('../../../stores/useLookups', () => ({ useLookups: () => ({ getOptions: () => [], availableLookups: [] }) }));
vi.mock('../../../stores/useTags', () => ({ useTags: () => ({ getTags: () => [], availableTagLists: [], declareTagList: vi.fn(), setTags: vi.fn() }) }));
vi.mock('../../../stores/useWorkflowStore', () => ({ useWorkflowStore: () => ({ workflows: [] }) }));
let copiado = '';
let hostDoGesto: { parent: unknown; record: unknown } | null = null;
vi.mock('../recordActions/useRecordActions', async () => {
  const { RECORD_ACTION_METADATA } = await import('../../../domain/schema/ui/recordActionMetadata');
  return {
    useRecordActions: () => [
      {
        slot: 'copyLink',
        metadata: { key: 'copyLink', title: 'Copiar link', icon: 'link', order: 0 },
        run: (host: { recordTabKey: string }) => { copiado = host.recordTabKey; },
      },
      ...(['clone', 'delete', 'unlink'] as const).map((key) => ({
        slot: RECORD_ACTION_METADATA[key].slot ?? key,
        metadata: RECORD_ACTION_METADATA[key],
        run: (host: { parent: unknown; record: unknown }) => { hostDoGesto = host; },
      })),
    ],
  };
});
vi.mock('../../../stores/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', photoURL: null }, userRole: 'USER', effectiveName: 'Fulano' }),
}));

const { useRecordListViewModel } = await import('./useRecordListViewModel');

const definition = (): ScreenDefinition => ({
  id: 'prazos',
  tenantId: 't1',
  origin: 'plugin',
  titleSingular: 'Prazo',
  titlePlural: 'Prazos',
  icon: 'time',
  dataCollection: 'deadlines',
  titleFieldKey: 'type',
  fields: [
    { key: 'type', label: 'Tipo', type: 'text', required: true, order: 0, origin: 'plugin' },
    { key: 'status', label: 'Status', type: 'select', required: false, order: 1, origin: 'plugin', filterable: true, options: [{ key: 'Pendente', label: 'Pendente' }, { key: 'Vencido', label: 'Vencido' }] },
  ],
  hasNotes: false,
  hasDocuments: false,
  hasTags: false,
  listActions: [],
  viewActionIds: [],
  cardActionIds: [],
  sidebarOrder: 0,
  enabled: true,
  createdAt: new Date(),
  createdBy: 'u1',
  updatedAt: new Date(),
}) as ScreenDefinition;

const record = (id: string, type: string, status: string, dia: number): EntityRecord =>
  ({ id, type, status, dueDate: new Date(2026, 7, dia) }) as unknown as EntityRecord;

const listar = (source: Parameters<typeof useRecordListViewModel>[0]) =>
  renderHook(() => useRecordListViewModel(source));

beforeEach(() => {
  watchQueryStub.mockClear();
  searchStub.mockReset();
  searchStub.mockImplementation(async () => []);
  abertas.length = 0;
  hostDoGesto = null;
  actionStore.actions = [];
  auth.effectivePermissions = [];
  auth.granted = null;
  state.others = [];
  state.known = {};
  ensureRecordsStub.mockClear();
  state.definition = definition();
  state.records = [
    record('a', 'Recurso', 'Pendente', 20),
    record('b', 'Audiência', 'Vencido', 5),
    record('c', 'Petição', 'Pendente', 12),
  ];
});

const source = (extra: Partial<Parameters<typeof useRecordListViewModel>[0]> = {}) => ({
  screenKey: 'prazos',
  savedFiltersKey: 'dyn:prazos',
  ...extra,
});

/**
 * Ver a tela é ler a coleção dela, e a coleção pode não levar o nome da tela. Enquanto a listagem não
 * respondia isso, a aba salva de quem perdeu o acesso abria uma lista que o servidor mantinha vazia —
 * o menu já não oferecia a tela, mas o link ainda a alcançava.
 */
describe('useRecordListViewModel — permissão de ler', () => {
  it('a permissão cobrada é da COLEÇÃO da tela, não da chave dela', () => {
    auth.granted = ['deadlines.read'];
    expect(listar(source()).result.current.canRead).toBe(true);

    auth.granted = ['prazos.read'];
    expect(listar(source()).result.current.canRead).toBe(false);
  });

  it('sem a permissão, as quatro respostas são NÃO — não só a de ler', () => {
    auth.granted = [];
    const vm = listar(source()).result.current;

    expect([vm.canRead, vm.canCreate, vm.canUpdate, vm.canDeleteRecords])
      .toEqual([false, false, false, false]);
  });
});

/**
 * A ordem da coleção é a de cadastro (mais recente primeiro), que serve a um cadastro e não a uma
 * agenda: uma lista de prazos se lê do vencimento mais próximo ao mais distante.
 */
describe('useRecordListViewModel — ordenação', () => {
  it('sem comparador, a ordem é a que a coleção entrega', () => {
    const { result } = listar(source());
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('o comparador declarado reordena a lista já filtrada', () => {
    const porVencimento = (x: EntityRecord, y: EntityRecord) =>
      (x.dueDate as Date).getTime() - (y.dueDate as Date).getTime();
    const { result } = listar(source({ sortRecords: porVencimento }));
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('na aba do pai, a ordem declarada vale em records E em filteredRecords', () => {
    state.records = [
      { ...record('a', 'Recurso', 'Pendente', 20), caseId: 'p1' },
      { ...record('b', 'Audiência', 'Vencido', 5), caseId: 'p1' },
      { ...record('x', 'Outro', 'Pendente', 1), caseId: 'p2' },
      { ...record('c', 'Petição', 'Pendente', 12), caseId: 'p1' },
    ] as EntityRecord[];
    const porVencimento = (x: EntityRecord, y: EntityRecord) =>
      (x.dueDate as Date).getTime() - (y.dueDate as Date).getTime();
    const { result } = listar(source({
      parent: { entityKey: 'cases', fieldKeys: ['caseId'], recordId: 'p1' },
      sortRecords: porVencimento,
    }));

    expect(result.current.records.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });
});

/**
 * A ordem que a TELA declara (`listOrder`), sem uma linha de código: é ela que põe a aba de filhos de
 * um registro na ordem do vencimento, e não na do cadastro.
 */
describe('useRecordListViewModel — ordem declarada pela tela', () => {
  const comVencimento = (listOrder: ScreenDefinition['listOrder']): ScreenDefinition => {
    const base = definition();
    return {
      ...base,
      listOrder,
      fields: [
        ...base.fields,
        { key: 'dueDate', label: 'Vencimento', type: 'date', required: false, order: 2, origin: 'plugin' },
      ],
    } as ScreenDefinition;
  };
  const doPai = () => {
    state.records = [
      { ...record('a', 'Recurso', 'Pendente', 20), caseId: 'p1' },
      { ...record('b', 'Audiência', 'Vencido', 5), caseId: 'p1' },
      { ...record('c', 'Petição', 'Pendente', 12), caseId: 'p1' },
    ] as EntityRecord[];
  };
  const naAba = { parent: { entityKey: 'cases', fieldKeys: ['caseId'], recordId: 'p1' }, paginate: true };

  // #75: a aba de filhos de um registro de outro container ficava vazia — a consulta seguia o container.
  it('na aba do pai, a tela que herda dele pede a consulta na raiz do pai; a que não herda, como antes', () => {
    // A declaração mora na tela DONA da coleção: aqui, a que não é visão sobre outra.
    const { dataCollection: _bound, ...own } = definition();
    void _bound;
    state.definition = {
      ...own,
      memberVisibility: { userFields: [], inheritFrom: { field: 'caseId' }, rootField: 'caseId', rootCollection: 'cases' },
    } as ScreenDefinition;
    doPai();
    listar(source(naAba));
    expect(watchQueryStub).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'prazos', anyOf: [{ field: 'caseId', op: '==', value: 'p1' }] }),
      { root: { collection: 'cases', id: 'p1' } },
    );

    watchQueryStub.mockClear();
    state.definition = definition();
    listar(source(naAba));
    expect(watchQueryStub).toHaveBeenCalledWith(expect.objectContaining({ collection: 'deadlines' }));
  });

  it('na aba do pai, os filhos saem na ordem declarada — e a consulta continua sendo a dos filhos', () => {
    state.definition = comVencimento([{ path: 'dueDate', dir: 'asc' }]);
    doPai();
    const { result } = listar(source(naAba));

    expect(result.current.records.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(watchQueryStub).toHaveBeenCalledWith(expect.objectContaining({
      anyOf: [{ field: 'caseId', op: '==', value: 'p1' }],
      orderBy: null,
    }));
  });

  it('a ordem escrita em código pela extensão vence a declarada', () => {
    state.definition = comVencimento([{ path: 'dueDate', dir: 'asc' }]);
    doPai();
    const porTipoDecrescente = (x: EntityRecord, y: EntityRecord) => String(y.type).localeCompare(String(x.type));
    const { result } = listar(source({ ...naAba, sortRecords: porTipoDecrescente }));

    expect(result.current.records.map((r) => r.id)).toEqual(['a', 'c', 'b']);
  });

  it('a chave de um campo que a tela não tem mais sai da ordem, sem derrubar a lista', () => {
    state.definition = comVencimento([{ path: 'apagado', dir: 'asc' }]);
    doPai();
    const { result } = listar(source(naAba));
    expect(result.current.records.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('na listagem própria, a ordem declarada deixa de paginar por cadastro e avisa quando a janela enche', () => {
    state.definition = comVencimento([{ path: 'dueDate', dir: 'desc' }]);
    state.records = Array.from({ length: 500 }, (_, index) => record(`r${index}`, 'Recurso', 'Pendente', 1 + (index % 28)));
    const { result } = listar(source({ paginate: true }));

    expect(watchQueryStub).not.toHaveBeenCalled();
    expect(result.current.hasMore).toBe(false);
    expect(result.current.windowNotice).toBe('core.records/list.order.window');
    const dias = result.current.records.map((r) => (r.dueDate as Date).getDate());
    expect(dias[0]).toBe(28);
    expect(dias.at(-1)).toBe(1);
  });

  it('na listagem própria com ordem declarada, o filtro por opção vai ao servidor e volta na ordem da tela (#122)', () => {
    state.definition = comVencimento([{ path: 'dueDate', dir: 'asc' }]);
    doPai();
    const { result } = listar(source({ paginate: true }));
    act(() => result.current.setFilterTokens([{ key: 'status', values: ['Pendente'] }]));

    expect(watchQueryStub).toHaveBeenLastCalledWith(expect.objectContaining({
      allOf: [{ field: 'status', op: '==', value: 'Pendente' }],
      orderBy: null,
    }));
    const dias = result.current.records.map((r) => (r.dueDate as Date).getDate());
    expect(dias).toEqual([...dias].sort((x, y) => x - y));
  });

  it('o filtro que fica na janela cheia da ordem declarada diz que olhou só ela — também sem nenhum resultado (#122)', () => {
    const base = comVencimento([{ path: 'dueDate', dir: 'desc' }]);
    state.definition = { ...base, fields: base.fields.map((f) => (f.key === 'dueDate' ? { ...f, filterable: true } : f)) } as ScreenDefinition;
    state.records = Array.from({ length: 500 }, (_, index) => record(`r${index}`, 'Recurso', 'Pendente', 1 + (index % 28)));
    const { result } = listar(source({ paginate: true }));
    act(() => result.current.setFilterTokens([{ key: 'dueDate', values: ['2030-01-01'] }]));

    expect(watchQueryStub).not.toHaveBeenCalled();
    expect(result.current.filteredRecords).toEqual([]);
    expect(result.current.windowNotice).toBe('core.records/list.order.filter.window');
  });
});

/**
 * Abrir a listagem JÁ FILTRADA. O recado é endereçado pela chave da TELA, e chega por dois caminhos
 * porque são duas situações: a aba que ainda vai abrir e a que já está aberta.
 */
describe('useRecordListViewModel — intenção de navegação', () => {
  it('a listagem abre com o filtro deixado antes de ela montar', () => {
    setNavigationIntent('prazos', [{ key: 'status', values: ['Vencido'] }]);

    const { result } = listar(source());
    expect(result.current.filterTokens).toEqual([{ key: 'status', values: ['Vencido'] }]);
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['b']);
  });

  it('o recado é consumido: remontar não reaplica o filtro de antes', () => {
    setNavigationIntent('prazos', [{ key: 'status', values: ['Vencido'] }]);
    listar(source());

    const { result } = listar(source());
    expect(result.current.filterTokens).toEqual([]);
  });

  it('a listagem JÁ ABERTA recebe o novo filtro pela assinatura', () => {
    const { result } = listar(source());
    expect(result.current.filteredRecords).toHaveLength(3);

    act(() => setNavigationIntent('prazos', [{ key: 'status', values: ['Vencido'] }]));

    expect(result.current.filterTokens).toEqual([{ key: 'status', values: ['Vencido'] }]);
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['b']);
  });

  it('a lista presa a um pai, aberta em segundo plano, não toma o recado da lista da tela (#171)', () => {
    const naAbaDoPai = listar(source({ parent: { entityKey: 'cases', fieldKeys: ['caseId'], recordId: 'p1' } }));

    act(() => setNavigationIntent('prazos', [{ key: 'status', values: ['Vencido'] }]));
    expect(naAbaDoPai.result.current.filterTokens).toEqual([]);

    const { result } = listar(source({ defaultFilterTokens: [{ key: 'status', values: ['Pendente'] }] }));
    expect(result.current.filterTokens).toEqual([{ key: 'status', values: ['Vencido'] }]);
  });

  it('o recado vence os filtros de partida de quem desenha a lista em código (#171)', () => {
    setNavigationIntent('prazos', [{ key: 'status', values: ['Vencido'] }]);

    const { result } = listar(source({ defaultFilterTokens: [{ key: 'status', values: ['Pendente'] }] }));
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['b']);
  });

  it('sem recado, valem os filtros de partida declarados pela tela', () => {
    const { result } = listar(source({ defaultFilterTokens: [{ key: 'status', values: ['Pendente'] }] }));
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['a', 'c']);
  });
});

/**
 * O ENDEREÇO de um registro é o que a tela declara. Sem isto, a auditoria e as menções abriam a tela
 * de leitura de uma notícia enquanto "copiar link" copiava o endereço do formulário: o mesmo registro
 * com dois endereços, e o da área de transferência não era o que o usuário estava vendo.
 */
describe('useRecordListViewModel — endereço do registro', () => {
  it('sem prefixo declarado, copiar link usa a aba genérica', () => {
    state.definition = { ...definition(), listActions: ['copyLink'] } as ScreenDefinition;
    const { result } = listar(source());

    result.current.getCardActions(state.records[0]).find((a) => a.key === 'copyLink')!.onClick();
    expect(copiado).toBe('view-dyn:prazos:a');
  });

  it('com `recordTabPrefix`, copiar link aponta para a tela que a declaração escolheu', () => {
    state.definition = {
      ...definition(),
      listActions: ['copyLink'],
      recordTabPrefix: 'news-read:',
    } as ScreenDefinition;
    const { result } = listar(source());

    result.current.getCardActions(state.records[0]).find((a) => a.key === 'copyLink')!.onClick();
    expect(copiado).toBe('news-read:a');
  });

  it('o host da lista ainda vence a declaração, para a extensão que endereça diferente', () => {
    state.definition = { ...definition(), listActions: ['copyLink'], recordTabPrefix: 'news-read:' } as ScreenDefinition;
    const { result } = listar(source({
      recordTabKeys: (id: string) => ({ view: `proprio:${id}`, clone: `proprio:clone:${id}` }),
    }));

    result.current.getCardActions(state.records[0]).find((a) => a.key === 'copyLink')!.onClick();
    expect(copiado).toBe('proprio:a');
  });
});

/**
 * A ação CUSTOMIZADA no cartão da listagem. O teste nasceu de um relato: a mesma ação, habilitada
 * nos dois lugares do Form Design, aparecia no cabeçalho do registro e não no cartão.
 */
describe('useRecordListViewModel — ações customizadas do cartão', () => {
  const acao = (over: Record<string, unknown> = {}) => ({
    id: 'a1',
    tenantId: 't1',
    key: 'teste',
    title: 'teste permission',
    icon: 'apps',
    workflowId: 'w1',
    enabled: true,
    danger: false,
    order: 0,
    hiddenWhen: null,
    disabledWhen: null,
    ...over,
  });

  it('a ação habilitada em `cardActionIds` aparece no cartão', () => {
    actionStore.actions = [acao()];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    const acoes = result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1));
    expect(acoes.map((a) => a.key)).toContain('a1');
  });

  it('`hiddenWhen` verdadeiro esconde a ação do cartão', () => {
    actionStore.actions = [acao({ hiddenWhen: 'true' })];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    expect(result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1))).toEqual([]);
  });

  it('`disabledWhen` verdadeiro mantém a ação VISÍVEL, apenas desabilitada', () => {
    actionStore.actions = [acao({ disabledWhen: 'true' })];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    const [acaoCartao] = result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1));
    expect(acaoCartao).toMatchObject({ key: 'a1', disabled: true });
  });

  /**
   * O teste que pegou o defeito: as permissões chegam pelo CONTEXTO da avaliação. Enquanto vinham de
   * um gate de módulo empurrado por efeito, a primeira pintura da listagem avaliava com o conjunto
   * vazio e a ação sumia do cartão para sempre.
   */
  it('hasPermission no cartão enxerga a coleção da tela e as permissões de quem olha', () => {
    auth.effectivePermissions = ['deadlines.delete'];
    actionStore.actions = [acao({ hiddenWhen: '!hasPermission("<entity>.delete")' })];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    expect(result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1)).map((a) => a.key))
      .toContain('a1');
  });

  /**
   * O `confirmMessage` era honrado no cabeçalho do registro e ignorado no cartão: a mesma ação
   * perguntava num lugar e disparava direto no outro.
   */
  it('a ação com `confirmMessage` PERGUNTA antes de disparar, também no cartão', () => {
    actionStore.actions = [acao({ confirmMessage: 'Tem certeza?' })];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    const registro = record('r1', 'Prazo', 'Pendente', 1);
    const [acaoCartao] = result.current.getCardActions(registro);

    expect(result.current.pendingCardAction).toBeNull();
    act(() => acaoCartao.onClick());
    expect(result.current.pendingCardAction).toMatchObject({
      action: expect.objectContaining({ id: 'a1' }),
      record: expect.objectContaining({ id: 'r1' }),
    });

    act(() => result.current.cancelPendingCardAction());
    expect(result.current.pendingCardAction).toBeNull();
  });

  it('sem `confirmMessage`, o clique dispara direto', () => {
    actionStore.actions = [acao()];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    const [acaoCartao] = result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1));

    act(() => acaoCartao.onClick());
    expect(result.current.pendingCardAction).toBeNull();
  });

  /**
   * O DONO do escritório não tem perfil nenhum: o que ele tem é o curinga. Enquanto o conjunto
   * efetivo saía sem ele, `can()` deixava o dono passar e `hasPermission` na mesma tela dizia que
   * não — a mesma pergunta com duas respostas conforme por onde se perguntasse.
   */
  it('o curinga do dono responde SIM a qualquer padrão na expressão', () => {
    auth.effectivePermissions = ['*'];
    actionStore.actions = [acao({ hiddenWhen: '!hasPermission("<entity>.delete")' })];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    expect(result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1)).map((a) => a.key))
      .toContain('a1');
  });

  it('sem a permissão, a mesma expressão esconde a ação do cartão', () => {
    auth.effectivePermissions = ['deadlines.read'];
    actionStore.actions = [acao({ hiddenWhen: '!hasPermission("<entity>.delete")' })];
    state.definition = { ...definition(), cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar({ screenKey: 'prazos', savedFiltersKey: 'prazos' });
    expect(result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1))).toEqual([]);
  });
});

/**
 * A aba de um pai que lista filhos com tela própria — os prazos de um processo. Enquanto a relação
 * olhava só a posse declarada, um vínculo obrigatório virava `related`: o cartão perdia Excluir e
 * ganhava Desvincular, que esvaziaria um campo que a validação exige.
 */
describe('useRecordListViewModel — relação com o pai', () => {
  const comVinculo = (required: boolean, extra: Partial<ScreenDefinition> = {}) => {
    const base = definition();
    state.definition = {
      ...base,
      listActions: ['delete'],
      fields: [
        ...base.fields,
        { key: 'caseId', label: 'Processo', type: 'reference', refEntity: 'cases', required, order: 2, origin: 'plugin' },
      ],
      ...extra,
    } as ScreenDefinition;
    state.records = [{ id: 'r1', type: 'Recurso', caseId: 'p1' } as unknown as EntityRecord];
  };
  const naAbaDoPai = () => listar(source({ parent: { entityKey: 'cases', fieldKeys: ['caseId'], recordId: 'p1' } }));
  const gestos = (result: ReturnType<typeof naAbaDoPai>['result']) =>
    result.current.getCardActions(state.records[0]).map((a) => a.key);

  it('vínculo obrigatório sem posse declarada: Excluir, e nunca Desvincular', () => {
    comVinculo(true);
    expect(gestos(naAbaDoPai().result)).toEqual(expect.arrayContaining(['delete']));
    expect(gestos(naAbaDoPai().result)).not.toContain('unlink');
  });

  it('a expressão vê `relation == "owned"` no vínculo obrigatório', () => {
    actionStore.actions = [{ id: 'a1', tenantId: 't1', key: 'k', title: 'só na posse', icon: 'apps', workflowId: 'w1', enabled: true, danger: false, order: 0, hiddenWhen: 'relation != "owned"', disabledWhen: null }];
    comVinculo(true, { cardActionIds: ['a1'] });
    expect(gestos(naAbaDoPai().result)).toContain('a1');
  });

  it('vínculo opcional sem posse: Desvincular, e não Excluir', () => {
    comVinculo(false);
    const keys = gestos(naAbaDoPai().result);
    expect(keys).toContain('unlink');
    expect(keys).not.toContain('delete');
  });
});

/**
 * O lado de lá de um vínculo muitos-para-muitos: os processos de que uma pessoa é parte, em qualquer
 * polo. A trava comparava UM campo por igualdade — num `multi` a lista ficava vazia, Desvincular
 * gravava `null` e apagava todas as partes, e o registro novo nascia solto.
 */
describe('useRecordListViewModel — trava por campo multi e por vários campos', () => {
  const comPolos = (extra: { required?: boolean } = {}) => {
    const base = definition();
    state.definition = {
      ...base,
      listActions: ['delete'],
      fields: [
        ...base.fields,
        { key: 'activePoleIds', label: 'Polo ativo', type: 'reference', refEntity: 'persons', multi: true, required: !!extra.required, order: 2, origin: 'plugin' },
        { key: 'passivePoleIds', label: 'Polo passivo', type: 'reference', refEntity: 'persons', multi: true, required: false, order: 3, origin: 'plugin' },
        { key: 'lawyerId', label: 'Advogado', type: 'reference', refEntity: 'persons', required: false, order: 4, origin: 'plugin' },
      ],
    } as ScreenDefinition;
    state.records = [
      { id: 'ativo', type: 'A', activePoleIds: ['pe1', 'pe2'], passivePoleIds: ['pe3'] },
      { id: 'passivo', type: 'B', activePoleIds: ['pe9'], passivePoleIds: ['pe1'] },
      { id: 'sozinho', type: 'C', activePoleIds: ['pe1'], passivePoleIds: [] },
      { id: 'alheio', type: 'D', activePoleIds: ['pe2'], passivePoleIds: ['pe3'] },
      { id: 'antigo', type: 'E', activePoleIds: 'pe1' },
    ] as unknown as EntityRecord[];
  };
  const dePessoa = (fieldKeys: string[]) =>
    listar(source({ parent: { entityKey: 'persons', fieldKeys, recordId: 'pe1' } }));
  const doRegistro = (id: string) => state.records.find((r) => r.id === id)!;

  it('num campo multi, entra o registro cuja lista CONTÉM o pai', () => {
    comPolos();
    expect(dePessoa(['activePoleIds']).result.current.records.map((r) => r.id))
      .toEqual(['ativo', 'sozinho', 'antigo']);
  });

  it('com vários campos, basta UM apontar — e nada se repete', () => {
    comPolos();
    expect(dePessoa(['activePoleIds', 'passivePoleIds']).result.current.records.map((r) => r.id))
      .toEqual(['ativo', 'passivo', 'sozinho', 'antigo']);
  });

  it('o campo multi continua no cartão e no filtro: os outros ids informam', () => {
    comPolos();
    const { result } = dePessoa(['activePoleIds']);
    expect(result.current.definition?.fields.map((f) => f.key)).toContain('activePoleIds');
    expect(result.current.getFieldText(doRegistro('ativo'), 'activePoleIds')).not.toBe('');
  });

  it('o registro novo nasce preso pelo PRIMEIRO campo', () => {
    comPolos();
    dePessoa(['passivePoleIds', 'activePoleIds']).result.current.openNewRecord();
    expect(abertas).toEqual(['new-dyn:prazos:parent:persons:pe1:passivePoleIds']);
  });

  it('Desvincular recebe todos os campos da trava', () => {
    comPolos();
    const { result } = dePessoa(['activePoleIds', 'passivePoleIds']);
    result.current.getCardActions(doRegistro('ativo')).find((a) => a.key === 'unlink')!.onClick();
    expect(hostDoGesto?.parent).toEqual({ fieldKeys: ['activePoleIds', 'passivePoleIds'], recordId: 'pe1', required: false });
  });

  it('multi obrigatório com outras partes: ainda é relação, e Desvincular aparece', () => {
    comPolos({ required: true });
    const keys = dePessoa(['activePoleIds']).result.current
      .getCardActions(doRegistro('ativo')).map((a) => a.key);
    expect(keys).toContain('unlink');
    expect(keys).not.toContain('delete');
  });

  it('multi obrigatório em que o pai é o ÚNICO id: posse, e Desvincular some', () => {
    comPolos({ required: true });
    const keys = dePessoa(['activePoleIds']).result.current
      .getCardActions(doRegistro('sozinho')).map((a) => a.key);
    expect(keys).toContain('delete');
    expect(keys).not.toContain('unlink');
  });

  it('um campo único continua escondido do cartão, como sempre', () => {
    comPolos();
    state.records = [{ id: 'r', type: 'A', lawyerId: 'pe1' } as unknown as EntityRecord];
    const { result } = dePessoa(['lawyerId']);
    expect(result.current.records.map((r) => r.id)).toEqual(['r']);
    expect(result.current.getFieldText(state.records[0], 'lawyerId')).toBe('');
    expect(result.current.getFieldText(state.records[0], 'type')).toBe('A');
  });
});

/**
 * A importação na aba do pai. O alvo da referência precisa ser uma entidade conhecida — aqui, a própria
 * coleção da tela (um prazo que aponta para o prazo de origem).
 */
describe('useRecordListViewModel — importar na aba do pai', () => {
  const comOrigem = (allowImport: boolean | null = true) => {
    const base = definition();
    state.definition = {
      ...base,
      allowImport,
      fields: [
        ...base.fields,
        { key: 'originId', label: 'Origem', type: 'reference', refEntity: 'deadlines', required: false, order: 2, origin: 'plugin' },
        { key: 'relatedIds', label: 'Relacionados', type: 'reference', refEntity: 'deadlines', multi: true, required: false, order: 3, origin: 'plugin' },
      ],
    } as ScreenDefinition;
  };
  const naAba = (fieldKeys: string[]) =>
    listar(source({ parent: { entityKey: 'deadlines', fieldKeys, recordId: 'd1' } })).result;

  it('presa por UM campo de referência única, oferece a importação com o pai já decidido', () => {
    comOrigem();
    const result = naAba(['originId']);
    expect(result.current.recordImport).toMatchObject({ isOpen: false, parent: { fieldKey: 'originId', recordId: 'd1' }, screenTitle: 'Prazos' });
    act(() => result.current.recordImport?.open());
    expect(result.current.recordImport?.isOpen).toBe(true);
    act(() => result.current.recordImport?.close());
    expect(result.current.recordImport?.isOpen).toBe(false);
  });

  it('não oferece onde a tela filha não declara `allowImport`, mesmo com a permissão', () => {
    comOrigem(null);
    expect(naAba(['originId']).current.recordImport).toBeNull();
    comOrigem(false);
    expect(naAba(['originId']).current.recordImport).toBeNull();
  });

  it('não oferece numa trava multi, por vários campos, nem na lista própria da tela', () => {
    comOrigem();
    expect(naAba(['relatedIds']).current.recordImport).toBeNull();
    expect(naAba(['originId', 'relatedIds']).current.recordImport).toBeNull();
    expect(listar(source()).result.current.recordImport).toBeNull();
  });

  it('não oferece a quem não tem `record-import.run`, nem a quem não cria NEM altera', () => {
    comOrigem();
    auth.granted = ['deadlines.read', 'deadlines.create', 'deadlines.import'];
    expect(naAba(['originId']).current.recordImport).toBeNull();
    auth.granted = ['deadlines.read', 'record-import.run', 'deadlines.import'];
    expect(naAba(['originId']).current.recordImport).toBeNull();
    auth.granted = ['deadlines.read', 'deadlines.update', 'record-import.run', 'deadlines.import'];
    expect(naAba(['originId']).current.recordImport).not.toBeNull();
  });

  it('não oferece a quem importa e grava, mas não tem a importação DESTA tela (#29)', () => {
    comOrigem();
    auth.granted = ['deadlines.read', 'deadlines.update', 'record-import.run', 'outra.import'];
    expect(naAba(['originId']).current.recordImport).toBeNull();
  });
});

/**
 * A importação presa ao container de trabalho (#119): a lista aberta pelo menu, de uma tela que herda
 * DIRETO da tela de container, importa como a aba do registro escolhido no topo. Aqui a tela de container é
 * a própria coleção (um prazo que aponta o prazo de origem) — o que a conta lê é a raiz resolvida.
 */
describe('useRecordListViewModel — importar no container de trabalho (#119)', () => {
  afterEach(() => { state.records = []; });
  const herdaDaOrigem = (via?: string) => {
    const base = definition();
    state.definition = {
      ...base,
      id: 'deadlines',
      dataCollection: undefined,
      allowImport: true,
      memberVisibility: { userFields: [], rootField: 'originId', rootCollection: 'deadlines', ...(via ? { viaCollection: via } : {}) },
      fields: [
        ...base.fields,
        { key: 'originId', label: 'Origem', type: 'reference', refEntity: 'deadlines', required: false, order: 2, origin: 'plugin' },
      ],
    } as ScreenDefinition;
    state.records = [record('d1', 'Audiência', 'Pendente', 3)];
  };
  const noContainer = (selectedId: string | null, extra: Partial<Parameters<typeof useRecordListViewModel>[0]> = {}) =>
    renderHook(() => useRecordListViewModel({ screenKey: 'deadlines', savedFiltersKey: 'dyn:deadlines', ...extra }), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WorkingContainerContext.Provider value={{ collection: 'deadlines', selectedId, select: () => undefined }}>
          {children}
        </WorkingContainerContext.Provider>
      ),
    }).result;

  it('com um container escolhido, a lista do menu importa presa a ele, pelo campo da herança', () => {
    herdaDaOrigem();
    expect(noContainer('d1').current.recordImport).toMatchObject({
      parent: { fieldKey: 'originId', recordId: 'd1' },
      containerTitle: 'Audiência',
    });
  });

  it('com "Todos os meus", a importação é a da lista própria — o vínculo volta a ser coluna', () => {
    herdaDaOrigem();
    expect(noContainer(null).current.recordImport).toBeNull();
  });

  it('a escolha que a pessoa já não vê não prende a importação, como não estreita a lista', () => {
    herdaDaOrigem();
    expect(noContainer('outro').current.recordImport).toBeNull();
  });

  it('na cadeia (a raiz vem por outra tela), o vínculo é a fonte e continua coluna', () => {
    herdaDaOrigem('lotes');
    expect(noContainer('d1').current.recordImport).toBeNull();
  });

  it('na aba de um registro, quem prende é o pai da aba, não o container', () => {
    herdaDaOrigem();
    expect(noContainer('d1', { parent: { entityKey: 'deadlines', fieldKeys: ['originId'], recordId: 'd9' } }).current.recordImport)
      .toMatchObject({ parent: { fieldKey: 'originId', recordId: 'd9' }, containerTitle: null });
  });
});

/**
 * O que o cartão DECLARADO (`cardTemplate`) pergunta à listagem. A promessa é de paridade: o mesmo
 * campo formatado do cartão padrão, e o `hiddenWhen` de um nó respondido como o de um botão.
 */
describe('useRecordListViewModel — perguntas do cartão declarado', () => {
  it('getCardFieldItem formata qualquer campo da tela, marcado para a listagem ou não', () => {
    const { result } = listar(source());
    const item = result.current.getCardFieldItem(record('r1', 'Recurso', 'Vencido', 1), 'status');
    expect(item).toMatchObject({ key: 'status', value: 'Vencido', type: 'text' });
    expect(item?.badges).toBeUndefined();
    expect(result.current.getCardFieldItem(record('r1', 'Recurso', 'Vencido', 1), 'sumiu')).toBeNull();
  });

  it('badges: true pede as etiquetas da opção mesmo sem optionsColored', () => {
    const { result } = listar(source());
    const item = result.current.getCardFieldItem(record('r1', 'Recurso', 'Vencido', 1), 'status', { badges: true });
    expect(item?.badges).toEqual([{ label: 'Vencido', color: undefined }]);
  });

  it('isCardNodeHidden responde como o hiddenWhen de uma ação do cartão, com o mesmo escopo', () => {
    auth.effectivePermissions = ['deadlines.delete'];
    const { result } = listar(source());
    const vencido = record('b', 'Audiência', 'Vencido', 5);
    expect(result.current.isCardNodeHidden(vencido, 'status == "Vencido"')).toBe(true);
    expect(result.current.isCardNodeHidden(vencido, 'status == "Pendente"')).toBe(false);
    expect(result.current.isCardNodeHidden(vencido, '!hasPermission("<entity>.delete")')).toBe(false);
    expect(result.current.isCardNodeHidden(vencido, 'surface == "list"')).toBe(true);
    expect(result.current.isCardNodeHidden(vencido, undefined)).toBe(false);
    expect(result.current.isCardNodeHidden(vencido, 'isso não parseia ((')).toBe(false);
  });

  it('cada ação diz por quais nomes um cartão declarado a escolhe', () => {
    actionStore.actions = [{ id: 'a1', tenantId: 't1', key: 'concluir', sourceId: 'com.acme:concluir', title: 'Concluir', icon: 'apps', workflowId: 'w1', enabled: true, danger: false, order: 0, hiddenWhen: null, disabledWhen: null }];
    state.definition = { ...definition(), listActions: ['copyLink'], cardActionIds: ['a1'] } as ScreenDefinition;

    const { result } = listar(source());
    expect(result.current.getCardActions(record('r1', 'Prazo', 'Pendente', 1)).map((action) => action.refs))
      .toEqual([['copyLink'], ['a1', 'concluir', 'com.acme:concluir']]);
  });

  it('a pré-visualização não consome o recado de "abrir já filtrada" da listagem de verdade', () => {
    setNavigationIntent('prazos', [{ key: 'status', values: ['Vencido'] }]);

    const preview = listar(source({ ignoreNavigationIntent: true }));
    expect(preview.result.current.filterTokens).toEqual([]);

    const { result } = listar(source());
    expect(result.current.filterTokens).toEqual([{ key: 'status', values: ['Vencido'] }]);
  });
});

/**
 * A busca livre procura também no servidor: o registro fora dos 500 carregados entra na lista — e
 * continua obedecendo aos outros filtros que a pessoa montou.
 */
describe('useRecordListViewModel — busca no servidor', () => {
  const outside = (id: string, status: string) =>
    ({ id, collection: 'deadlines', type: 'Embargos 8227479', status, dueDate: new Date(2026, 7, 1) }) as unknown as EntityRecord;

  it('o achado pelo servidor fora da janela entra, e o que não passa nos outros filtros fica de fora', async () => {
    searchStub.mockImplementation(async () => [outside('z1', 'Pendente'), outside('z2', 'Vencido')]);
    const { result } = listar(source());

    act(() => result.current.setFilterTokens([{ key: 'search', values: ['8227479'] }, { key: 'status', values: ['Pendente'] }]));

    await waitFor(() => expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['z1']));
    expect(searchStub).toHaveBeenCalledWith('deadlines', '8227479', expect.any(Number));
  });

  it('sem texto de busca, não consulta o servidor', async () => {
    const { result } = listar(source());
    act(() => result.current.setFilterTokens([{ key: 'status', values: ['Pendente'] }]));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(searchStub).not.toHaveBeenCalled();
    expect(result.current.filteredRecords.map((r) => r.id)).toEqual(['a', 'c']);
  });
});

describe('useRecordListViewModel — paginação', () => {
  it('sem paginar, a lista fica na janela da coleção, como sempre', () => {
    const { result } = listar(source());
    expect(watchQueryStub).not.toHaveBeenCalled();
    expect(result.current.hasMore).toBe(false);
  });

  it('a listagem paginada pede a primeira página e diz se há mais', () => {
    state.records = Array.from({ length: 50 }, (_, index) => record(`r${index}`, 'Recurso', 'Pendente', 1));
    const { result } = listar(source({ paginate: true }));
    expect(watchQueryStub).toHaveBeenCalledWith(expect.objectContaining({ collection: 'deadlines', limit: 50 }));
    expect(result.current.hasMore).toBe(true);
    expect(result.current.windowNotice).toBeNull();
  });

  it('com filtro e mais a trazer, avisa que mostra só os primeiros que atendem', () => {
    state.records = Array.from({ length: 500 }, (_, index) => record(`r${index}`, 'Recurso', 'Pendente', 1));
    const { result } = listar(source({ paginate: true }));
    act(() => result.current.setFilterTokens([{ key: 'status', values: ['Pendente'] }]));
    expect(watchQueryStub).toHaveBeenLastCalledWith(expect.objectContaining({ allOf: [{ field: 'status', op: '==', value: 'Pendente' }] }));
    expect(result.current.windowNotice).toBe('core.records/list.filter.window');
  });
});

/**
 * O cartão seguia uma conta própria da trava, que não via o pai: na aba da fatura lançada, a linha
 * oferecia Excluir e Duplicar, e a aba oferecia o "novo" — três gestos que o servidor recusava (#130).
 * Agora a conta é a do formulário, e é ela que as expressões leem como `lock`.
 */
describe('useRecordListViewModel — a trava no cartão e na aba (#130)', () => {
  const fatura = (status: string) => ({ id: 'inv1', status } as unknown as EntityRecord);
  const telaDoPai = (): ScreenDefinition => ({
    ...definition(),
    id: 'invoices',
    dataCollection: null,
    lock: { field: 'status', in: ['posted'], delete: true, clone: false },
  }) as ScreenDefinition;
  const linhas = (extra: Partial<ScreenDefinition> = {}) => {
    const base = definition();
    state.definition = {
      ...base,
      listActions: ['clone', 'delete'],
      parentEntity: 'invoices',
      parentFieldKey: 'invoiceId',
      parentRelation: 'owned',
      lock: { fromParent: true },
      fields: [
        ...base.fields,
        { key: 'invoiceId', label: 'Fatura', type: 'reference', refEntity: 'invoices', required: true, order: 2, origin: 'plugin' },
      ],
      ...extra,
    } as ScreenDefinition;
    state.others = [telaDoPai()];
    state.records = [{ id: 'l1', type: 'Linha', invoiceId: 'inv1' } as unknown as EntityRecord];
  };
  const naAbaDa = (pai: EntityRecord) => listar(source({
    parent: { entityKey: 'invoices', fieldKeys: ['invoiceId'], recordId: 'inv1' },
    parentRecord: pai as unknown as Record<string, unknown>,
  }));
  const gestos = (result: { current: { getCardActions: (record: EntityRecord) => { key: string }[] } }) =>
    result.current.getCardActions(state.records[0]).map((action) => action.key);

  it('na aba da fatura lançada, a linha não oferece Excluir nem Duplicar, e a aba não oferece o novo', () => {
    linhas();
    const { result } = naAbaDa(fatura('posted'));
    expect(gestos(result)).not.toContain('delete');
    expect(gestos(result)).not.toContain('clone');
    expect(result.current.canCreate).toBe(false);
  });

  it('na aba da fatura em rascunho, tudo volta', () => {
    linhas();
    const { result } = naAbaDa(fatura('draft'));
    expect(gestos(result)).toEqual(expect.arrayContaining(['clone', 'delete']));
    expect(result.current.canCreate).toBe(true);
  });

  it('na aba, vale o pai ABERTO — não a cópia que o store conhecia antes do lançamento', () => {
    linhas();
    state.known = { invoices: [fatura('draft')] };
    expect(gestos(naAbaDa(fatura('posted')).result)).not.toContain('delete');
  });

  it('fora da aba, o pai é pedido por id — e, conhecido, trava o cartão', () => {
    linhas();
    const { result, rerender } = listar(source());
    expect(ensureRecordsStub).toHaveBeenCalledWith('invoices', ['inv1']);
    expect(gestos(result)).toContain('delete');
    state.known = { invoices: [fatura('posted')] };
    rerender();
    expect(gestos(result)).not.toContain('delete');
  });

  it('a ação do escritório lê `lock` — a mesma resposta que esconde os gestos', () => {
    actionStore.actions = [
      { id: 'a1', tenantId: 't1', key: 'k1', title: 'só livre', icon: 'apps', workflowId: 'w1', enabled: true, danger: false, order: 0, hiddenWhen: 'lock.locked', disabledWhen: null },
      { id: 'a2', tenantId: 't1', key: 'k2', title: 'só pelo pai', icon: 'apps', workflowId: 'w1', enabled: true, danger: false, order: 1, hiddenWhen: 'lock.by != "parent"', disabledWhen: null },
    ];
    linhas({ cardActionIds: ['a1', 'a2'] });
    expect(gestos(naAbaDa(fatura('posted')).result)).toEqual(expect.arrayContaining(['a2']));
    expect(gestos(naAbaDa(fatura('posted')).result)).not.toContain('a1');
    expect(gestos(naAbaDa(fatura('draft')).result)).toContain('a1');
    expect(gestos(naAbaDa(fatura('draft')).result)).not.toContain('a2');
  });

  it('a trava por estado com `clone: false` tira Duplicar do cartão, como do cabeçalho', () => {
    state.definition = { ...telaDoPai(), id: 'prazos', dataCollection: 'deadlines', listActions: ['clone', 'delete'] } as ScreenDefinition;
    state.records = [fatura('posted'), fatura('draft')];
    const { result } = listar(source());
    expect(result.current.getCardActions(state.records[0]).map((a) => a.key)).toEqual([]);
    expect(result.current.getCardActions(state.records[1]).map((a) => a.key)).toEqual(['clone', 'delete']);
  });

  it('Duplicar pede `create`: sem ela, o cartão não o oferece', () => {
    state.definition = { ...definition(), listActions: ['clone'] } as ScreenDefinition;
    auth.granted = ['deadlines.read'];
    const { result } = listar(source());
    expect(result.current.getCardActions(state.records[0]).map((a) => a.key)).toEqual([]);
  });

  it('a janela de edição fechada responde `lock.by == "window"`', () => {
    actionStore.actions = [
      { id: 'a1', tenantId: 't1', key: 'k1', title: 'prazo vencido', icon: 'apps', workflowId: 'w1', enabled: true, danger: false, order: 0, hiddenWhen: 'lock.by != "window"', disabledWhen: null },
    ];
    state.definition = { ...definition(), cardActionIds: ['a1'], editWindow: { minutes: 5 } } as ScreenDefinition;
    state.records = [{ id: 'velho', type: 'Velho', createdAt: new Date(2020, 0, 1) } as unknown as EntityRecord];
    const { result } = listar(source());
    expect(result.current.getCardActions(state.records[0]).map((a) => a.key)).toEqual(['a1']);
  });
});

/**
 * O modal de exclusão lia `record.title` — um campo que só existe quando a tela o chama assim. Toda tela
 * cujo campo-título tem outra chave confirmava `excluir ""`, sem a pessoa ver o que apagava (#133).
 */
describe('useRecordListViewModel — o nome no modal de exclusão (#133)', () => {
  const pedirExclusao = (result: ReturnType<typeof listar>['result'], alvo: EntityRecord) => {
    act(() => result.current.getCardActions(alvo).find((a) => a.key === 'delete')!.onClick());
    act(() => (hostDoGesto as unknown as { requestDelete: () => void }).requestDelete());
  };

  it('cita o registro pelo campo-título declarado, como o cartão', () => {
    state.definition = { ...definition(), listActions: ['delete'] } as ScreenDefinition;
    const { result } = listar(source());
    expect(result.current.deleteTitle).toBe('');
    pedirExclusao(result, state.records[0]);
    expect(result.current.recordToDelete?.id).toBe('a');
    expect(result.current.deleteTitle).toBe('Recurso');
    expect(result.current.deleteTitle).toBe(result.current.getCardTitle(state.records[0]));
  });

  it('título vazio vira o "Sem título" do catálogo, e não aspas vazias', () => {
    state.definition = { ...definition(), listActions: ['delete'] } as ScreenDefinition;
    state.records = [record('z', '', 'Pendente', 1)];
    const { result } = listar(source());
    pedirExclusao(result, state.records[0]);
    expect(result.current.deleteTitle).toMatch(/record\.untitled$/);
  });
});
