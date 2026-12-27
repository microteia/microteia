import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assistantSession, assistantSkills } from './assistantSession';

const body = (name: string) => ({ 'SKILL.md': `---\nname: ${name}\ndescription: "Sobre ${name}"\n---\n` });
let disabled = new Set<string>();
vi.mock('../di/container', () => ({
  getDI: () => ({
    getAgentSkillSource: () => ({
      personal: async (_tenant: string, user: string) => (user === 'ana' ? [{ name: 'minha', files: body('minha') }] : []),
      organization: async () => ({
        skills: [{ name: 'fechar', requiredPermissions: ['notas.update'], files: body('fechar') }],
        disabledExtensionSkills: disabled,
      }),
    }),
    getInstalledExtensionCache: () => ({ skills: async () => [{ owner: 'com.acme.x', skill: { name: 'triar', files: body('triar') } }] }),
  }),
}));

const of = async (user: string, permissions: string[]) =>
  (await assistantSkills(assistantSession('t1', user, permissions))).map(({ command }) => command);

describe('as skills do assistente são as que a pessoa teria pelo MCP (#174)', () => {
  beforeEach(() => { disabled = new Set(); });

  it('a pessoal só com a permissão e só a do dono; a da organização, com o que ela exige', async () => {
    expect(await of('ana', ['agent-skills.personal'])).toEqual(['minha', 'triar']);
    expect(await of('ana', [])).toEqual(['triar']);
    expect(await of('bia', ['agent-skills.personal', 'notas.update'])).toEqual(['fechar', 'triar']);
  });

  it('a de extensão desligada pela organização não aparece', async () => {
    disabled = new Set(['com.acme.x/triar']);
    expect(await of('bia', [])).toEqual([]);
  });

  it('a descrição vai junto', async () => {
    expect(await assistantSkills(assistantSession('t1', 'bia', []))).toEqual([{ command: 'triar', description: 'Sobre triar' }]);
  });
});
