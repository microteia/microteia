import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from './authenticateAgent';
import { createSchemaContext } from '../../domain/schema/screenEntity';
import { UNRESTRICTED_PERMISSION } from '../../domain/schema/access/memberPermissions';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { runAgentOperation } from './runAgentOperation';

/**
 * Issue #76: as ferramentas de registro do agente devolviam o documento cru, com os termos de busca, as
 * reservas de chave e a raiz de visibilidade — campos que o `describe_screen` não anuncia e que o modelo
 * tratava como dado.
 */
const ctx = createSchemaContext([{ id: 'notas', titleSingular: 'Nota', titleFieldKey: 'numero', fields: [] }], [], []);

const stored = {
  numero: 'NF-1',
  searchTerms: ['nf', '1'],
  keyRefs: { numero: 'k1' },
  visibilityRoot: 'E1',
};

const query = vi.fn();
const upsert = vi.fn();
const getById = vi.fn();
vi.mock('../workflow/query/runWorkflowQuery', () => ({ runWorkflowQuery: (...args: unknown[]) => query(...args) }));
vi.mock('../workflow/mutation/runWorkflowMutation', () => ({
  runWorkflowUpsert: (...args: unknown[]) => upsert(...args),
  runWorkflowRemove: vi.fn(),
}));
vi.mock('../../data/services/FirestoreWorkflowMutationRepository', () => ({
  FirestoreWorkflowMutationRepository: class { getById = (...args: unknown[]) => getById(...args); },
}));
vi.mock('../../domain/schema/memberVisibility', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../domain/schema/memberVisibility')>()),
  readerSeesRecordThrough: async () => true,
}));
vi.mock('../settings/tenantTimeZone', () => ({ tenantTimeZone: async () => 'America/Sao_Paulo' }));
vi.mock('../settings/tenantBusinessCalendars', () => ({ tenantBusinessCalendars: async () => undefined }));
vi.mock('./agentContext', () => ({ agentRun: async () => ({ context: {} }), agentReader: vi.fn() }));
vi.mock('../di/container', () => ({
  getDI: () => ({ getScreenDefinitionCache: () => ({ getSchemaContext: async () => ctx }) }),
}));
vi.mock('../firebase/initFirebase', () => ({ getDb: () => ({}) }));

const session: AgentSession = {
  tenantId: 'escritorio1',
  userId: 'membro1',
  grantId: 'acesso1',
  grantName: 'Claude',
  permissions: [UNRESTRICTED_PERMISSION],
  ceiling: [UNRESTRICTED_PERMISSION],
  expiresAt: null,
  lastUsedAt: null,
  containers: [],
};

const catalog: MessageCatalog = { locale: 'en', messages: {} };

const BOOKKEEPING = ['searchTerms', 'keyRefs', 'visibilityRoot'];
const leaked = (record: unknown): string[] =>
  BOOKKEEPING.filter((key) => key in (record as Record<string, unknown>));

describe('as ferramentas de registro do agente não devolvem a contabilidade da plataforma (#76)', () => {
  beforeEach(() => {
    query.mockReset();
    upsert.mockReset();
    getById.mockReset();
  });

  it('search_records', async () => {
    query.mockResolvedValue({ ok: true, value: { results: [{ id: 'r1', ...stored }], count: 1, scanned: 1, complete: true } });
    const outcome = await runAgentOperation('search_records', { collection: 'notas' }, session, catalog);
    const records = (outcome as { value: { records: Record<string, unknown>[] } }).value.records;
    expect(records).toEqual([{ id: 'r1', numero: 'NF-1' }]);
  });

  it('get_record', async () => {
    getById.mockResolvedValue({ ...stored });
    const outcome = await runAgentOperation('get_record', { collection: 'notas', id: 'r1' }, session, catalog);
    const record = (outcome as { value: Record<string, unknown> }).value;
    expect(record.numero).toBe('NF-1');
    expect(leaked(record)).toEqual([]);
  });

  it.each(['create_record', 'update_record'])('%s', async (tool) => {
    upsert.mockResolvedValue({ ok: true, value: { id: 'r1', created: tool === 'create_record', record: { id: 'r1', ...stored } } });
    const outcome = await runAgentOperation(tool, { collection: 'notas', id: 'r1', data: { numero: 'NF-1' } }, session, catalog);
    const record = (outcome as { value: { record: Record<string, unknown> } }).value.record;
    expect(record).toEqual({ id: 'r1', numero: 'NF-1' });
  });
});
