import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { CORE_MARKETPLACE_MESSAGES } from '../../../plugins/messages/coreMarketplace';
import { packageSkillIssues } from './pluginSkills';
import { packageIssues } from './pluginReferences';
import { isTranslationOnlyPackage } from '../i18n/translationPackage';

const SKILL_MD = '---\nname: triage\ndescription: "Triage the queue"\n---\n\n# Triage\n';

const pkg = (skills: unknown, kernel = '^2.188.0'): MarketplacePlugin => ({
  manifest: { id: 'com.exemplo.x', version: '1.0.0', kernel, name: 'X' },
  summary: 's',
  workflows: [],
  skills,
}) as unknown as MarketplacePlugin;

const skill = (over: Record<string, unknown> = {}) => ({ name: 'triage', files: { 'SKILL.md': SKILL_MD }, ...over });
const codes = (skills: unknown, kernel?: string): string[] =>
  packageSkillIssues(pkg(skills, kernel)).map((one) => one.message.replace('@core.marketplace/issue.skill.', ''));

describe('as skills de um pacote', () => {
  it('pacote sem skills não tem o que conferir, em kernel nenhum', () => {
    expect(codes(undefined, '*')).toEqual([]);
    expect(codes([], '*')).toEqual([]);
  });

  it('a bem formada passa, com permissões e arquivos em subpasta', () => {
    expect(codes([skill({
      requiredPermissions: ['request.read'],
      files: { 'SKILL.md': SKILL_MD, 'references/a-b_c.v2.md': 'x', 'scripts/run.py': 'print(1)' },
    })])).toEqual([]);
  });

  it.each([
    ['name', skill({ name: 'Triage' })],
    ['name', skill({ name: 'a--b' })],
    ['name', skill({ name: 'anthropic-skills' })],
    ['shape', { name: 'triage' }],
    ['shape', 'triage'],
    ['permissions', skill({ requiredPermissions: 'request.read' })],
    ['no-skill-file', skill({ files: { 'skill.md': SKILL_MD } })],
    ['path', skill({ files: { 'SKILL.md': SKILL_MD, '../fora.md': 'x' } })],
    ['path', skill({ files: { 'SKILL.md': SKILL_MD, '/raiz.md': 'x' } })],
    ['path', skill({ files: { 'SKILL.md': SKILL_MD, 'a/.oculto': 'x' } })],
    ['path', skill({ files: { 'SKILL.md': SKILL_MD, 'com espaço.md': 'x' } })],
    ['path', skill({ files: { 'SKILL.md': SKILL_MD, __proto: 'x', '__x__': 'x' } })],
    ['text', skill({ files: { 'SKILL.md': SKILL_MD, 'a.md': 'a\u0000b' } })],
    ['text', skill({ files: { 'SKILL.md': SKILL_MD, 'a.md': '\uD800' } })],
    ['text', skill({ files: { 'SKILL.md': SKILL_MD, 'a.md': 12 } })],
    ['frontmatter-missing', skill({ files: { 'SKILL.md': '# Triage' } })],
    ['frontmatter', skill({ files: { 'SKILL.md': SKILL_MD.replace('"Triage the queue"', 'yes') } })],
    ['frontmatter-name', skill({ name: 'other' })],
    ['description', skill({ files: { 'SKILL.md': SKILL_MD.replace('Triage the queue', 'a'.repeat(1025)) } })],
  ])('recusa por %s', (code, one) => {
    expect(codes([one])).toEqual([code]);
  });

  it('nome repetido no mesmo pacote', () => {
    expect(codes([skill(), skill()])).toEqual(['duplicate']);
  });

  it('a faixa de kernel que aceita um núcleo sem skills é recusada', () => {
    expect(codes([skill()], '^2.187.0')).toEqual(['kernel']);
    expect(codes([skill()], '*')).toEqual(['kernel']);
  });

  it('a porta única a cobra, e toda mensagem existe no catálogo', () => {
    const issues = packageIssues(pkg([skill({ name: 'Triage' })], '*')).filter((one) => one.message.includes('issue.skill.'));
    expect(issues).toHaveLength(2);
    for (const issue of issues) expect(CORE_MARKETPLACE_MESSAGES).toHaveProperty([issue.message.split('/')[1]]);
  });

  it('um pacote que traz skill não é só tradução', () => {
    expect(isTranslationOnlyPackage(pkg([skill()]))).toBe(false);
  });
});
