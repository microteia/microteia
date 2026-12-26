import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '../agent/authenticateAgent';
import { createSchemaContext } from '../../domain/schema/screenEntity';
import { agentMcp } from './agentMcp';

/**
 * O endpoint por HTTP de verdade, nas duas revisões do protocolo (#174): o que está em jogo é status e
 * cabeçalho, e um teste que chamasse as peças soltas não veria nenhum dos dois.
 */
const SKILL_MD = '---\nname: triage\ndescription: "Triage the queue"\n---\n\n# Triagem é aqui\n';
const RULES = 'Regra única';
const files = { 'SKILL.md': SKILL_MD, 'references/rules.md': RULES };
const OPEN = { owner: 'com.acme.queue', skill: { name: 'triage', files } };
const RESTRICTED = { owner: 'com.acme.other', skill: { name: 'secret', requiredPermissions: ['x.read', 'x.update'], files } };

let permissions: string[] = [];
let served: unknown[] | Error = [];
let organization: { skills: unknown[]; disabledExtensionSkills: Set<string> } = { skills: [], disabledExtensionSkills: new Set() };
let personal: Record<string, unknown[]> = {};
let personalSkills = false;

vi.mock('../agent/authenticateAgent', () => ({
  agentAuthDeps: () => ({}),
  authenticateAgent: async (): Promise<{ ok: true; session: AgentSession }> => ({
    ok: true,
    session: {
      tenantId: 't1', userId: 'u1', grantId: 'g1', grantName: 'Claude', permissions, ceiling: permissions, personalSkills,
      expiresAt: null, lastUsedAt: new Date(), containers: [],
    } as unknown as AgentSession,
  }),
}));
vi.mock('../agent/agentLocale', () => ({ agentLocale: async () => 'en' }));
vi.mock('../di/container', () => ({
  getDI: () => ({
    getInstalledExtensionCache: () => ({ skills: async () => { if (served instanceof Error) throw served; return served; }, messageBundles: async () => [] }),
    getAgentSkillSource: () => ({
      organization: async () => organization,
      personal: async (_tenantId: string, userId: string) => personal[userId] ?? [],
    }),
    getScreenDefinitionCache: () => ({ getSchemaContext: async () => createSchemaContext([], [], []) }),
    getAgentGrantRepository: () => ({ touch: async () => undefined }),
  }),
}));
vi.mock('../firebase/initFirebase', () => ({ getDb: () => ({}) }));

let server: Server;
let url = '';
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((request, response) => { void agentMcp(request as never, response as never); });
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
beforeEach(() => {
  permissions = ['queue.read'];
  served = [OPEN, RESTRICTED];
  organization = { skills: [], disabledExtensionSkills: new Set() };
  personal = {};
  personalSkills = false;
});

const VERSION = '2026-07-28';
const post = async (body: Record<string, unknown>, headers: Record<string, string> = {}) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer mt_x', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
  });
  return { status: response.status, body: await response.json() as { result?: Record<string, unknown>; error?: Record<string, unknown> } };
};
const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}, version = VERSION) => {
  const name = method === 'tools/call' ? params.name : method === 'resources/read' ? params.uri : undefined;
  return post(
    {
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    },
    { 'mcp-protocol-version': version, 'mcp-method': method, ...(typeof name === 'string' ? { 'mcp-name': name } : {}), ...headers },
  );
};
const URI = 'skill://com.acme.queue/triage/SKILL.md';
const SECRET = 'skill://com.acme.other/secret/SKILL.md';

describe('a revisão 2026-07-28', () => {
  it('server/discover anuncia as skills', async () => {
    const { status, body } = await modern('server/discover');
    expect(status).toBe(200);
    expect(body.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [VERSION],
      capabilities: { tools: {}, resources: {}, extensions: { 'io.modelcontextprotocol/skills': {} } },
      cacheScope: 'private',
    });
    expect(body.result?.ttlMs).toBeGreaterThan(0);
  });

  it('skills/list traz o cabeçalho e o resumo dos bytes que resources/read entrega', async () => {
    const { body } = await modern('skills/list');
    const [entry, ...others] = body.result?.skills as { uri: string; frontmatter: unknown; resources: { uri: string; digest: string; size: number }[] }[];
    expect(others).toEqual([]);
    expect(entry.uri).toBe(URI);
    expect(entry.frontmatter).toEqual({ name: 'triage', description: 'Triage the queue' });
    expect(entry.resources).toHaveLength(2);
    for (const resource of entry.resources) {
      const read = await modern('resources/read', { uri: resource.uri });
      const [content] = read.body.result?.contents as { uri: string; text: string }[];
      const bytes = Buffer.from(content.text, 'utf8');
      expect(content.uri).toBe(resource.uri);
      expect(bytes.length).toBe(resource.size);
      expect(`sha256:${createHash('sha256').update(bytes).digest('hex')}`).toBe(resource.digest);
    }
  });

  it('a skill fora do alcance não é listada, e a leitura direta responde como a que não existe', async () => {
    for (const [method, uri] of [['skills/get', SECRET], ['resources/read', SECRET]] as const) {
      const refused = await modern(method, { uri });
      const missing = await modern(method, { uri: 'skill://com.nada/x/SKILL.md' });
      expect(refused.body.error?.code).toBe(-32602);
      expect(missing.body.error?.code).toBe(-32602);
    }
    // Todas as permissões declaradas, e não uma delas.
    permissions = ['x.read'];
    expect((await modern('skills/get', { uri: SECRET })).body.error).toBeDefined();
    permissions = ['x.read', 'x.update'];
    expect((await modern('skills/get', { uri: SECRET })).body.result?.skill).toMatchObject({ uri: SECRET });
  });

  it('tirada a extensão do ar, a lista esvazia', async () => {
    served = [];
    expect((await modern('skills/list')).body.result?.skills).toEqual([]);
    expect((await modern('skills/get', { uri: URI })).body.error?.code).toBe(-32602);
  });

  it('cabeçalho ausente ou diferente do corpo é 400', async () => {
    const wrong: Record<string, string>[] = [{ 'mcp-method': 'tools/list' }, { 'mcp-protocol-version': '2025-03-26' }];
    for (const headers of wrong) {
      const { status, body } = await modern('skills/list', {}, headers);
      expect(status).toBe(400);
      expect(body.error?.code).toBe(-32020);
    }
    const unnamed = await modern('resources/read', { uri: URI }, { 'mcp-name': 'outra' });
    expect(unnamed.body.error?.code).toBe(-32020);
    const encoded = `=?base64?${Buffer.from(URI).toString('base64')}?=`;
    expect((await modern('resources/read', { uri: URI }, { 'mcp-name': encoded })).status).toBe(200);
  });

  it('versão que não falamos é 400 com as que falamos; sem `_meta`, parâmetro inválido', async () => {
    const other = await modern('skills/list', {}, {}, '2027-01-01');
    expect(other.status).toBe(400);
    expect(other.body.error).toMatchObject({ code: -32022, data: { supported: [VERSION, '2025-03-26'], requested: '2027-01-01' } });
    const bare = await post({ method: 'skills/list' }, { 'mcp-protocol-version': VERSION, 'mcp-method': 'skills/list' });
    expect(bare.status).toBe(400);
    expect(bare.body.error?.code).toBe(-32602);
  });

  it('método desconhecido é 404', async () => {
    const { status, body } = await modern('prompts/list');
    expect(status).toBe(404);
    expect(body.error?.code).toBe(-32601);
  });

  it('a ferramenta get_skill lista, lê e recusa', async () => {
    const call = async (args: Record<string, unknown>) => {
      const { body } = await modern('tools/call', { name: 'get_skill', arguments: args });
      expect(body.result).toMatchObject({ resultType: 'complete' });
      expect(body.result).not.toHaveProperty('ttlMs');
      return body.result as { isError?: boolean; content: { text: string }[] };
    };
    const list = await call({});
    expect(list.content[0].text).toContain('Triage the queue');
    expect(list.content[0].text).not.toContain('secret');
    expect((await call({ name: 'triage' })).content[0].text).toContain('Triagem é aqui');
    expect((await call({ name: 'com.acme.queue/triage', file: 'references/rules.md' })).content[0].text).toContain(RULES);
    expect((await call({ name: 'secret' })).isError).toBe(true);
    expect((await call({ name: 'triage', file: 'constructor' })).isError).toBe(true);
    served = [OPEN, { ...OPEN, owner: 'com.acme.second' }];
    expect((await call({ name: 'triage' })).isError).toBe(true);
  });
});

describe('as skills da organização e as pessoais (#174, fase 2)', () => {
  const uris = async (): Promise<string[]> =>
    ((await modern('skills/list')).body.result?.skills as { uri: string }[]).map((one) => one.uri);
  const text = (name: string) => ({ 'SKILL.md': SKILL_MD.replace('name: triage', `name: ${name}`) });
  const ORG = 'skill://organization/closing/SKILL.md';
  const MINE = 'skill://personal/mine/SKILL.md';

  it('a pessoal só chega ao dono, e enquanto ele tem a permissão', async () => {
    personal = { u1: [{ name: 'mine', files: text('mine') }], u2: [{ name: 'theirs', files: text('theirs') }] };
    expect(await uris()).toEqual([URI]);
    expect((await modern('resources/read', { uri: MINE })).body.error?.code).toBe(-32602);
    personalSkills = true;
    expect(await uris()).toEqual([MINE, URI]);
    expect((await modern('resources/read', { uri: 'skill://personal/theirs/SKILL.md' })).body.error?.code).toBe(-32602);
  });

  it('a da organização cobra as permissões que declara', async () => {
    organization = { ...organization, skills: [{ name: 'closing', requiredPermissions: ['x.read'], files: text('closing') }] };
    expect(await uris()).toEqual([URI]);
    expect((await modern('skills/get', { uri: ORG })).body.error?.code).toBe(-32602);
    permissions = ['x.read'];
    expect(await uris()).toEqual([ORG, URI]);
  });

  it('a de extensão desligada some, e a cópia da organização fica no lugar', async () => {
    organization = { skills: [{ name: 'triage', files: text('triage') }], disabledExtensionSkills: new Set(['com.acme.queue/triage']) };
    expect(await uris()).toEqual(['skill://organization/triage/SKILL.md']);
    const { body } = await modern('tools/call', { name: 'get_skill', arguments: { name: 'triage' } });
    expect(body.result?.isError).not.toBe(true);
    expect(JSON.stringify(body.result)).toContain('organization');
  });
});

describe('o cliente de 2025-03-26 não percebe diferença', () => {
  it('initialize, a lista de ferramentas e o método desconhecido respondem como antes', async () => {
    const init = await post({ method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    expect(init.body.result?.protocolVersion).toBe('2025-03-26');
    expect(init.body.result).not.toHaveProperty('resultType');
    const tools = await post({ method: 'tools/list' }, { 'mcp-protocol-version': '2025-03-26' });
    expect(Object.keys(tools.body.result ?? {})).toEqual(['tools']);
    const unknown = await post({ method: 'prompts/list' });
    expect(unknown.status).toBe(200);
    expect(unknown.body.error?.code).toBe(-32601);
  });

  it('initialize com versão nova no cabeçalho continua sendo a era antiga', async () => {
    const { status, body } = await post({ method: 'initialize', params: {} }, { 'mcp-protocol-version': VERSION });
    expect(status).toBe(200);
    expect(body.result?.protocolVersion).toBe('2025-03-26');
  });
});

describe('a orientação da conexão (#175)', () => {
  const both = async (): Promise<unknown[]> => {
    const init = await post({ method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    const discover = await modern('server/discover');
    expect([init.status, discover.status]).toEqual([200, 200]);
    expect(init.body.result).toHaveProperty('serverInfo');
    expect(discover.body.result).toHaveProperty('supportedVersions');
    return [init.body.result?.instructions, discover.body.result?.instructions];
  };

  it('as duas eras nomeiam as skills do acesso, e só elas', async () => {
    const [old, current] = await both();
    expect(old).toBe(current);
    expect(old).toMatch(/get_skill/);
    expect(old).toMatch(/Skills: triage\.$/);
    expect(old).not.toContain('Triage the queue');
  });

  it('sem skill ao alcance não há orientação', async () => {
    served = [RESTRICTED];
    expect(await both()).toEqual([undefined, undefined]);
  });

  it('não conseguir ler as skills não impede a conexão', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    served = new Error('unavailable');
    expect(await both()).toEqual([undefined, undefined]);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('a resposta do discover vale o mesmo tempo que a lista de skills', async () => {
    const [discover, list] = [await modern('server/discover'), await modern('skills/list')];
    expect(discover.body.result?.ttlMs).toBe(list.body.result?.ttlMs);
  });
});
