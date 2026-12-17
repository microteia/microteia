// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from 'styled-components';
import { baseDarkTheme } from '../../../../shared/styles/theme';
import { ReportView } from './ReportView.view';
import { useReportFrame } from '../../../shared/report/reportFrame';
import type { ReportDefinition } from '../../../../domain/entities/Report';

const result = {
  shape: 'summary',
  columns: [],
  rows: [],
  totals: null,
  scanned: 3,
  complete: true,
  completeGroups: true,
  generatedAt: '2026-11-18T12:00:00.000Z',
};
const runReport = vi.fn(async (): Promise<Record<string, unknown>> => ({ result, issues: [] }));

const report = {
  id: 'r1',
  key: 'acme-revenue',
  title: 'Receita',
  origin: 'plugin',
  spec: {
    v: 1,
    dataset: { table: 'orders' },
    shape: { kind: 'summary', groupBy: [], values: [] },
    presentation: { prompts: [{ key: 'customer', path: 'customer', op: 'in', required: true }] },
  },
} as unknown as ReportDefinition;

/** O que o Store entrega agora: a troca de container (#107) troca a identidade de `runReport`. */
const store = { report, runReport };
/** A escolha da barra do topo (#74); `null` = "todos os meus". */
const working = { selectedId: null as string | null };

const label = vi.hoisted(() => (value: string | null | undefined, params?: Record<string, string>) =>
  `${value ?? ''}${params ? ` ${JSON.stringify(params)}` : ''}`);
vi.mock('../../../shared/i18n/useT', () => ({
  useLabel: () => label,
  useT: () => (key: string) => key,
  useLocaleFormat: () => ({ formatNumber: String, formatDate: String, formatDateTime: String }),
}));
vi.mock('../../../../stores/useReportDefinitions', () => ({
  useReportDefinitions: () => ({ getReport: () => store.report, runReport: store.runReport }),
}));
vi.mock('../../../../stores/useWorkingContainer', () => ({
  useWorkingContainer: () => ({ collection: 'customers', selectedId: working.selectedId, select: () => {} }),
}));
vi.mock('../../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ setTabTitle: () => {} }) }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => true }) }));
vi.mock('../../../shared/useOpenRecord', () => ({ useOpenRecord: () => () => {} }));
/** `customers` é a tela de container, e `orders.customer` aponta para ela (#120). */
vi.mock('../../../shared/report/useReportSchema', async () => {
  const { createSchemaContext } = await import('../../../../domain/schema/pathResolver');
  const field = (key: string, extra: Record<string, unknown> = {}) =>
    ({ key, label: key, type: 'text', required: false, order: 0, origin: 'design', ...extra });
  const ctx = createSchemaContext([
    { id: 'customers', titleSingular: 'Customer', titleFieldKey: 'name', fields: [field('name')], memberVisibility: { userFields: [], container: true } },
    { id: 'orders', titleSingular: 'Order', titleFieldKey: 'name', fields: [field('name'), field('month'), field('customer', { type: 'reference', refEntity: 'customers' })] },
  ] as never, []);
  return { useReportSchema: () => ({ ctx, table: 'orders' }) };
});
vi.mock('../../../shared/report/useReportGroupLabels', () => ({ useReportGroupLabels: () => () => '' }));
vi.mock('../../../shared/report/useEnsureReportReferences', () => ({ useEnsureReportReferences: () => {} }));
vi.mock('../../../shared/report/useReportCsv', () => ({ useReportExport: () => () => {} }));
vi.mock('../ReportTable', () => ({ ReportTable: (props: { onDrill: (target: unknown) => void }) => <button onClick={() => props.onDrill({ keys: [] })}>standard-table</button> }));
vi.mock('../ReportChart', () => ({ ReportChart: () => <span>standard-chart</span> }));
vi.mock('../ReportMatrix', () => ({ ReportMatrix: () => <span>standard-matrix</span> }));
vi.mock('../ReportDrill', () => ({ ReportDrill: () => null }));
vi.mock('../ReportSubscribe', () => ({
  ReportSubscribe: (props: { prompts: Record<string, unknown> }) => <span>{`subscribe:${JSON.stringify(props.prompts)}`}</span>,
}));
vi.mock('../FieldFilterInput', () => ({ FieldFilterInput: () => <span>standard-prompt</span> }));
vi.mock('../../../shared/report/useNarrowedContainerTitle', () => ({
  useNarrowedContainerTitle: () => (id: string | null | undefined) => id ?? null,
}));

/** A view da extensão: um seletor próprio, e o resultado que a moldura lhe entrega. */
const CustomerBody: React.FC<{ tabKey: string }> = () => {
  const frame = useReportFrame();
  return (
    <div>
      <button onClick={() => { void frame?.run({ customer: ['c1'] }); }}>pick-customer</button>
      <span>{`custom:${frame?.result ? frame.result.scanned : 'none'}`}</span>
    </div>
  );
};

const Broken: React.FC<{ tabKey: string }> = () => {
  throw new Error('boom');
};

const tree = (body?: React.ComponentType<{ tabKey: string }>) => (
  <ThemeProvider theme={baseDarkTheme}>
    <ReportView reportKey="acme-revenue" tabKey="rep:acme-revenue" body={body} />
  </ThemeProvider>
);
const renderView = (body?: React.ComponentType<{ tabKey: string }>) => render(tree(body));

beforeEach(() => {
  runReport.mockClear();
  store.report = report;
  store.runReport = runReport;
  working.selectedId = null;
});

/**
 * O corpo da aba do relatório desenhado pela view que a extensão declara (#3). A moldura — título,
 * botões, avisos — continua da plataforma, e é ela que executa: exportar e assinar agem sobre a
 * pergunta que a view fez.
 */
describe('ReportView — o corpo desenhado pela extensão', () => {
  it('sem view, o corpo é o padrão: a barra de filtros do relatório', () => {
    renderView();

    expect(screen.getByText('prompts.required')).toBeDefined();
  });

  it('com view, a barra, o gráfico e a tabela padrão saem, e o cabeçalho fica', () => {
    renderView(CustomerBody);

    expect(screen.queryByText('prompts.required')).toBeNull();
    expect(screen.getByText('custom:none')).toBeDefined();
    expect(screen.getByText('Receita')).toBeDefined();
    expect(screen.getByText('toolbar.export')).toBeDefined();
  });

  it('a view pergunta pela moldura, e a assinatura repete as respostas DELA', async () => {
    renderView(CustomerBody);

    await act(async () => { fireEvent.click(screen.getByText('pick-customer')); });

    expect(runReport).toHaveBeenCalledWith({ reportId: 'r1', prompts: { customer: ['c1'] } });
    expect(screen.getByText('custom:3')).toBeDefined();

    fireEvent.click(screen.getByText('subscribe.action'));
    expect(screen.getByText('subscribe:{"customer":["c1"]}')).toBeDefined();
  });

  it('a view que quebra devolve o corpo padrão, dizendo por quê — a aba nunca fica em branco', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderView(Broken);
    quiet.mockRestore();

    expect(screen.getByText('view.failed')).toBeDefined();
    expect(screen.getByText('prompts.required')).toBeDefined();
  });
});

/** A recusa do servidor é uma REFERÊNCIA com os valores dela em `details` — crua, quem lê vê a chave (#163). */
describe('ReportView — sem permissão', () => {
  it('a recusa é dita por extenso, com a permissão que faltou', async () => {
    store.report = { ...report, spec: { ...report.spec, presentation: {} } } as unknown as ReportDefinition;
    store.runReport = vi.fn(async () => {
      throw Object.assign(new Error('@core.access/permission.denied'), { details: { permission: 'orders.read' } });
    });
    await act(async () => { renderView(); });

    expect(screen.getByText('@core.access/permission.denied {"permission":"orders.read"}')).toBeDefined();
  });
});

/** O container de trabalho escolhido na barra do topo (#107). */
describe('ReportView — o container de trabalho', () => {
  const semFiltros = { ...report, spec: { ...report.spec, presentation: {} } } as unknown as ReportDefinition;

  it('diz a que container o número foi estreitado — quando o SERVIDOR diz que estreitou', async () => {
    store.report = semFiltros;
    store.runReport = vi.fn(async () => ({ result, issues: [], container: 'A' }));
    await act(async () => { renderView(); });

    expect(screen.getByText('result.narrowed')).toBeDefined();
  });

  it('sem estreitamento dito pelo servidor, não há linha nenhuma', async () => {
    store.report = semFiltros;
    await act(async () => { renderView(); });

    expect(runReport).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('result.narrowed')).toBeNull();
  });

  it('a troca de container refaz a pergunta que está na tela, e não a de abertura', async () => {
    const view = renderView(CustomerBody);
    await act(async () => { fireEvent.click(screen.getByText('pick-customer')); });

    const outroContainer = vi.fn(async () => ({ result, issues: [], container: 'B' }));
    store.runReport = outroContainer;
    await act(async () => { view.rerender(tree(CustomerBody)); });

    expect(outroContainer).toHaveBeenCalledWith({ reportId: 'r1', prompts: { customer: ['c1'] } });
  });

  it('o detalhamento aberto é refeito junto com o número, já com a função nova (#163)', async () => {
    store.report = semFiltros;
    const view = renderView();
    await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByText('standard-table')); });
    runReport.mockClear();

    const outroContainer = vi.fn(async () => ({ result, issues: [] }));
    store.runReport = outroContainer;
    await act(async () => { view.rerender(tree()); });

    expect(outroContainer).toHaveBeenCalledWith({ reportId: 'r1', prompts: {}, drill: { keys: [] } });
    expect(outroContainer).toHaveBeenCalledTimes(2);
    expect(runReport).not.toHaveBeenCalled();
  });

  it('o relatório que ainda espera a resposta de quem o abre não roda com a troca', async () => {
    const view = renderView();
    const outroContainer = vi.fn(async () => ({ result, issues: [] }));
    store.runReport = outroContainer;
    await act(async () => { view.rerender(tree()); });

    expect(runReport).not.toHaveBeenCalled();
    expect(outroContainer).not.toHaveBeenCalled();
  });
});

/** O filtro que começa no container escolhido na barra do topo (#120). */
describe('ReportView — o filtro que começa no container', () => {
  const porCliente = {
    ...report,
    spec: {
      ...report.spec,
      presentation: { prompts: [{ key: 'customer', path: 'customer', op: 'in', required: true, fromContainer: true }] },
    },
  } as unknown as ReportDefinition;

  it('com container escolhido, o obrigatório vem respondido por ele e o relatório abre executado', async () => {
    store.report = porCliente;
    working.selectedId = 'A';
    await act(async () => { renderView(); });

    expect(runReport).toHaveBeenCalledTimes(1);
    expect(runReport).toHaveBeenCalledWith({ reportId: 'r1', prompts: { customer: ['A'] } });
  });

  it('com "todos os meus", espera a resposta como antes', async () => {
    store.report = porCliente;
    await act(async () => { renderView(); });

    expect(runReport).not.toHaveBeenCalled();
  });

  it('trocar o container no topo troca o filtro que o seguia, e refaz a pergunta', async () => {
    store.report = porCliente;
    working.selectedId = 'A';
    const view = renderView();
    await act(async () => {});

    const outroContainer = vi.fn(async () => ({ result, issues: [] }));
    store.runReport = outroContainer;
    working.selectedId = 'B';
    await act(async () => { view.rerender(tree()); });

    expect(outroContainer).toHaveBeenCalledTimes(1);
    expect(outroContainer).toHaveBeenCalledWith({ reportId: 'r1', prompts: { customer: ['B'] } });
  });

  it('trocar para "todos os meus" não manda ao servidor a pergunta sem o obrigatório', async () => {
    store.report = porCliente;
    working.selectedId = 'A';
    const view = renderView();
    await act(async () => {});

    const outroContainer = vi.fn(async () => ({ result, issues: [] }));
    store.runReport = outroContainer;
    working.selectedId = null;
    await act(async () => { view.rerender(tree()); });

    expect(outroContainer).not.toHaveBeenCalled();
  });

  it('o fromContainer num campo que não aponta a tela de container não é preenchido', async () => {
    store.report = {
      ...report,
      spec: { ...report.spec, presentation: { prompts: [{ key: 'month', path: 'month', op: 'eq', required: true, fromContainer: true }] } },
    } as unknown as ReportDefinition;
    working.selectedId = 'A';
    await act(async () => { renderView(); });

    expect(runReport).not.toHaveBeenCalled();
  });

  it('o filtro sem fromContainer não é tocado pelo container', async () => {
    working.selectedId = 'A';
    await act(async () => { renderView(); });

    expect(runReport).not.toHaveBeenCalled();
  });
});
