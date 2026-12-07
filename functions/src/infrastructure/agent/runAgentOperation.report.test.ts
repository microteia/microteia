import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from './authenticateAgent';
import { createSchemaContext } from '../../domain/schema/screenEntity';
import { UNRESTRICTED_PERMISSION } from '../../domain/schema/access/memberPermissions';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import type { ReportSpec } from '../../domain/schema/report/reportSpec';
import { runAgentOperation } from './runAgentOperation';

/**
 * Issue #111: o `container` de uma chamada de `run_report` estreitava a SESSÃO, como um teto — e o rollup
 * que não se separa por raiz recusava com `rollup.restricted` até quem vê tudo. Agora ele é escolha, pelo
 * mesmo caminho da callable de relatório (#107): o teto do acesso continua teto, e a resposta diz qual
 * container de fato estreitou.
 */
const ctx = createSchemaContext([
  {
    id: 'empresas',
    titleSingular: 'Empresa',
    titleFieldKey: 'nome',
    fields: [{ key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' }],
    memberVisibility: { userFields: [], container: true },
  },
  { id: 'notas', titleSingular: 'Nota', titleFieldKey: 'numero', fields: [] },
], [], []);

const spec: ReportSpec = {
  v: 1,
  dataset: { table: 'notas', dimensions: [], measures: [{ key: 'total', op: 'count' }] },
  shape: { kind: 'summary', groupBy: [], values: ['total'] },
};

const runReportQuery = vi.fn();
vi.mock('../report/runReportQuery', () => ({ runReportQuery: (...args: unknown[]) => runReportQuery(...args) }));
vi.mock('./agentContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./agentContext')>();
  return {
    ...actual,
    agentRun: async (session: AgentSession) => ({ logs: [], context: { reader: actual.agentReader(session) } }),
  };
});
vi.mock('../di/container', () => ({
  getDI: () => ({ getScreenDefinitionCache: () => ({ getSchemaContext: async () => ctx }) }),
}));

/** O relatório que a busca encontra — trocado por teste. */
const current: { spec: ReportSpec } = { spec };
const found = { empty: false, docs: [{ id: 'r1', data: () => ({ key: 'vendas', spec: current.spec }) }] };
const query = { where: () => query, limit: () => query, get: async () => found };
const collection = { doc: () => ({ collection: () => collection, get: async () => ({ exists: false }) }), where: () => query };
vi.mock('../firebase/initFirebase', () => ({ getDb: () => ({ collection: () => collection }) }));

const base: AgentSession = {
  tenantId: 'escritorio1',
  userId: 'carla',
  grantId: '',
  grantName: '',
  permissions: [UNRESTRICTED_PERMISSION],
  ceiling: [],
  expiresAt: null,
  lastUsedAt: null,
  containers: [],
};

const catalog: MessageCatalog = { locale: 'en', messages: {} };

const run = (input: Record<string, unknown>, session: AgentSession = base) =>
  runAgentOperation('run_report', { report: 'vendas', ...input }, session, catalog);

const callOf = () => runReportQuery.mock.calls[0][0] as {
  context: { reader?: { containers?: string[] } };
  workingContainer?: { id: string; reader: { containers?: string[] } };
};

describe('run_report — o container da chamada é escolha, não teto (#111)', () => {
  beforeEach(() => runReportQuery.mockReset());

  it('chega ao relatório como container de trabalho, e o leitor do acesso segue inteiro', async () => {
    runReportQuery.mockResolvedValue({ ok: true, value: { rows: [] }, issues: [], container: 'A' });

    const outcome = await run({ container: 'A' });

    expect(callOf().workingContainer).toEqual({ id: 'A', reader: { uid: 'carla', permissions: ['*'], containers: ['A'] } });
    expect(callOf().context.reader?.containers).toBeUndefined();
    expect(outcome).toEqual({ ok: true, value: { rows: [], container: 'A' } });
  });

  it('o que o relatório não estreitou — o rollup que não se separa por raiz — volta inteiro, com container null', async () => {
    runReportQuery.mockResolvedValue({ ok: true, value: { rows: [] }, issues: [] });

    expect(await run({ container: 'A' })).toEqual({ ok: true, value: { rows: [], container: null } });
  });

  it('sem container, a resposta é a de sempre', async () => {
    runReportQuery.mockResolvedValue({ ok: true, value: { rows: [] }, issues: [] });

    expect(await run({})).toEqual({ ok: true, value: { rows: [] } });
    expect(await run({ container: '' })).toEqual({ ok: true, value: { rows: [] } });
    expect(runReportQuery.mock.calls.every(([input]) => !('workingContainer' in (input as object)))).toBe(true);
  });

  it('o teto do acesso continua teto: fora dele é o que não existe, e dentro dele a escolha não o alarga', async () => {
    runReportQuery.mockResolvedValue({ ok: true, value: {}, issues: [], container: 'A' });
    const restricted = { ...base, containers: ['A', 'B'] };

    const outside = await run({ container: 'C' }, restricted);
    expect(outside.ok).toBe(false);
    expect(runReportQuery).not.toHaveBeenCalled();

    await run({ container: 'A' }, restricted);
    expect(callOf().workingContainer?.reader.containers).toEqual(['A']);
    expect(callOf().context.reader?.containers).toEqual(['A', 'B']);
  });
});

describe('run_report — o filtro que começa no container (#120)', () => {
  const porEmpresa: ReportSpec = {
    ...spec,
    presentation: { prompts: [{ key: 'empresa', label: 'Empresa', path: 'empresa', op: 'in', required: true, fromContainer: true }] },
  };
  beforeEach(() => {
    runReportQuery.mockReset();
    current.spec = porEmpresa;
  });
  afterEach(() => { current.spec = spec; });

  it('o container da chamada responde o obrigatório que o agente não mandou', async () => {
    runReportQuery.mockResolvedValue({ ok: true, value: { rows: [] }, issues: [], container: 'A' });

    const outcome = await run({ container: 'A' });

    expect(outcome.ok).toBe(true);
    expect(callOf().workingContainer?.id).toBe('A');
  });

  it('sem container, o obrigatório continua recusado antes de rodar', async () => {
    const outcome = await run({});

    expect(outcome.ok).toBe(false);
    expect(runReportQuery).not.toHaveBeenCalled();
  });
});
