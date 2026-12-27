import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS, agentToolByName } from '../schema/agent/agentOps';
import { assistantTools, toolNeedsApproval, withWorkingContainer } from './assistantTools';

const names = (tools: ReturnType<typeof assistantTools>) => tools.map((tool) => tool.name);
const fixed = AGENT_TOOLS.filter((tool) => tool.permission.kind === 'fixed' && tool.mcpOnly !== true);
/** `install_extension` é só do MCP (#59): o assistente do app nunca a recebe. */
const viaAssistant = AGENT_TOOLS.filter((tool) => tool.mcpOnly !== true).map((tool) => tool.name);

describe('assistantTools', () => {
  it('com o curinga e escrita ligada, oferece todas', () => {
    expect(names(assistantTools(['*'], 'confirm', { hasSkills: true }))).toEqual(viaAssistant);
    expect(names(assistantTools(['*'], 'auto', { hasSkills: true }))).toEqual(viaAssistant);
  });

  it('com a escrita desligada, nenhuma ferramenta que grava chega ao modelo', () => {
    const offered = assistantTools(['*'], 'off', { hasSkills: true });
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.every((tool) => !tool.writes)).toBe(true);
    expect(names(offered)).toContain('search_records');
    expect(names(offered)).not.toContain('create_record');
  });

  it('tira a de permissão fixa que a pessoa não tem, e mantém as de coleção', () => {
    const offered = names(assistantTools([], 'confirm', { hasSkills: true }));
    for (const tool of fixed) expect(offered).not.toContain(tool.name);
    expect(offered).toContain('search_records');
    expect(offered).toContain('create_record');
  });

  it('a permissão fixa concedida traz a ferramenta de volta', () => {
    const one = fixed[0];
    if (one.permission.kind !== 'fixed') throw new Error('fixture');
    expect(names(assistantTools([one.permission.id], 'confirm', { hasSkills: true }))).toContain(one.name);
  });
});

describe('attach_document no assistente (#162)', () => {
  it('pede o id do arquivo enviado, e não o conteúdo — que o modelo não tem como escrever', () => {
    const attach = assistantTools(['*'], 'confirm', { hasSkills: true }).find((tool) => tool.name === 'attach_document')!;
    const schema = attach.inputSchema as { properties: Record<string, unknown>; required: string[] };
    expect(schema.required).toEqual(['collection', 'recordId', 'uploadId']);
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(['uploadId', 'fileName', 'type', 'description']));
    expect(schema.properties).not.toHaveProperty('content');
    expect(schema.properties).not.toHaveProperty('contentType');
    // O do MCP continua com o arquivo na chamada.
    expect((agentToolByName('attach_document')!.inputSchema as { properties: object }).properties).toHaveProperty('content');
  });
});

describe('get_skill no assistente (#174)', () => {
  it('só é oferecida quando há skill ao alcance, e lê em partes', () => {
    expect(names(assistantTools(['*'], 'confirm', { hasSkills: false }))).not.toContain('get_skill');
    const tool = assistantTools([], 'off', { hasSkills: true }).find((one) => one.name === 'get_skill')!;
    expect((tool.inputSchema as { properties: object }).properties).toHaveProperty('offset');
    expect((agentToolByName('get_skill')!.inputSchema as { properties: object }).properties).not.toHaveProperty('offset');
  });
});

describe('toolNeedsApproval', () => {
  it('só confirm, e só para o que grava', () => {
    expect(toolNeedsApproval(agentToolByName('create_record'), 'confirm')).toBe(true);
    expect(toolNeedsApproval(agentToolByName('search_records'), 'confirm')).toBe(false);
    expect(toolNeedsApproval(agentToolByName('create_record'), 'auto')).toBe(false);
    expect(toolNeedsApproval(null, 'confirm')).toBe(false);
  });
});

describe('ferramenta só do MCP (#59)', () => {
  it('install_extension nunca é oferecida ao assistente, nem com o curinga', () => {
    expect(names(assistantTools(['*'], 'auto', { hasSkills: true }))).not.toContain('install_extension');
    expect(agentToolByName('install_extension')?.mcpOnly).toBe(true);
  });
});

describe('withWorkingContainer (#111)', () => {
  const search = agentToolByName('search_records');
  const report = agentToolByName('run_report');
  const screens = agentToolByName('list_screens');

  it('a chamada que omite o container recebe o da barra do topo, nas ferramentas que o aceitam', () => {
    expect(withWorkingContainer(search, { collection: 'notas' }, 'A')).toEqual({ collection: 'notas', container: 'A' });
    expect(withWorkingContainer(report, { report: 'vendas' }, 'A')).toEqual({ report: 'vendas', container: 'A' });
  });

  it('o container dito pelo modelo — outro, ou "" para todos — passa intacto', () => {
    expect(withWorkingContainer(search, { collection: 'notas', container: 'B' }, 'A')).toEqual({ collection: 'notas', container: 'B' });
    expect(withWorkingContainer(search, { collection: 'notas', container: '' }, 'A')).toEqual({ collection: 'notas', container: '' });
  });

  it('sem escolha, ou em ferramenta sem container, nada muda', () => {
    expect(withWorkingContainer(search, { collection: 'notas' }, null)).toEqual({ collection: 'notas' });
    expect(withWorkingContainer(screens, {}, 'A')).toEqual({});
    expect(withWorkingContainer(null, {}, 'A')).toEqual({});
  });
});
