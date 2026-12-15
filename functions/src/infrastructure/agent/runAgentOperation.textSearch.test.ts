import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from './authenticateAgent';
import { createSchemaContext } from '../../domain/schema/screenEntity';
import { UNRESTRICTED_PERMISSION } from '../../domain/schema/access/memberPermissions';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { RECORD_SEARCH_AGENT_WINDOW, recordSearchSignature } from '../../domain/schema/recordSearch';
import { runAgentOperation } from './runAgentOperation';

/** O `text` de `search_records` (#151): o que é recusado, o que chega à consulta e o que a resposta conta. */

const campo = (key: string, type: 'text' | 'number') => ({ key, label: key, type, required: false, order: 0, origin: 'design' as const });
const fichas = { id: 'fichas', titleSingular: 'Ficha', titleFieldKey: 'nome', fields: [campo('nome', 'text')] };
const medidas = { id: 'medidas', titleSingular: 'Medida', titleFieldKey: '', fields: [campo('valor', 'number')] };
const ctx = createSchemaContext([fichas, medidas], [], []);

const query = vi.fn();
const getJob = vi.fn();
vi.mock('../workflow/query/runWorkflowQuery', () => ({ runWorkflowQuery: (...args: unknown[]) => query(...args) }));
vi.mock('../settings/tenantTimeZone', () => ({ tenantTimeZone: async () => 'America/Sao_Paulo' }));
vi.mock('../settings/tenantBusinessCalendars', () => ({ tenantBusinessCalendars: async () => undefined }));
vi.mock('./agentContext', () => ({ agentRun: async () => ({ context: {} }), agentReader: vi.fn() }));
vi.mock('../di/container', () => ({
  getDI: () => ({
    getScreenDefinitionCache: () => ({ getSchemaContext: async () => ctx }),
    getRecordSearchDeps: () => ({ repository: { getJob } }),
  }),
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
const search = (input: Record<string, unknown>) => runAgentOperation('search_records', input, session, catalog);

const found = { ok: true, value: { results: [{ id: 'f1', nome: 'Maria' }], count: 1, scanned: 3, complete: true } };
const done = { status: 'done', signature: recordSearchSignature(fichas) };

describe('search_records com `text` (#151)', () => {
  const log = vi.spyOn(console, 'log');

  beforeEach(() => {
    query.mockReset().mockResolvedValue(found);
    getJob.mockReset().mockResolvedValue(done);
    log.mockReset().mockImplementation(() => undefined);
  });
  afterEach(() => { log.mockReset(); });

  it('o texto vira os termos da consulta, com a janela do agente', async () => {
    const outcome = await search({ collection: 'fichas', text: 'María Silva' });
    expect(query.mock.calls[0][4]).toEqual({
      text: { term: 'maria', terms: ['maria', 'silva'], window: RECORD_SEARCH_AGENT_WINDOW },
    });
    expect(outcome).toEqual({ ok: true, value: { records: [{ id: 'f1', nome: 'Maria' }], count: 1, scanned: 3, complete: true } });
  });

  it('sem `text`, a consulta é a de sempre e o job da busca nem é lido', async () => {
    await search({ collection: 'fichas' });
    expect(query.mock.calls[0][4]).toEqual({});
    expect(getJob).not.toHaveBeenCalled();
  });

  it.each([
    ['nunca correu', null],
    ['em andamento', { ...done, status: 'running' }],
    ['de outra declaração', { ...done, signature: 'outra' }],
  ])('com a passada dos termos %s, a resposta é parcial e diz por quê', async (_caso, job) => {
    getJob.mockResolvedValue(job);
    const outcome = await search({ collection: 'fichas', text: 'maria' });
    expect((outcome as { value: unknown }).value).toMatchObject({ complete: false, indexing: true });
  });

  it('recusa a tela sem campo de texto e o texto curto demais, sem consultar nada', async () => {
    const semCampo = await search({ collection: 'medidas', text: 'maria' });
    const curto = await search({ collection: 'fichas', text: 'a' });
    expect(semCampo).toMatchObject({ ok: false, error: { ref: '@core.access/agent.search.no-fields' } });
    expect(curto).toMatchObject({ ok: false, error: { ref: '@core.access/agent.search.text-too-short' } });
    expect(query).not.toHaveBeenCalled();
  });

  it('a linha de log diz os campos e o custo, e nunca o que foi procurado', async () => {
    await search({ collection: 'fichas', text: 'maria', where: [{ path: 'nome', op: 'contains', value: 'segredo' }] });
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain('escritorio1/fichas [text, nome contains]: scanned 3, returned 1');
    expect(line).not.toMatch(/maria|segredo/i);
  });
});
