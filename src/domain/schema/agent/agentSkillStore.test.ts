import { describe, expect, it } from 'vitest';
import {
  STORED_SKILL_MAX_BYTES,
  declaredSkillName,
  newSkillFiles,
  readStoredSkill,
  renameSkillFiles,
  skillFileChanges,
  underCurrentName,
  storedSkillIssues,
} from './agentSkillStore';

describe('newSkillFiles', () => {
  it('a skill nova já passa na conferência, qualquer que seja a descrição', () => {
    for (const description of ['Triagem: "tudo"', 'yes', 'duas\nlinhas', '# não é comentário']) {
      const files = newSkillFiles('triagem', description);
      expect(storedSkillIssues({ name: 'triagem', files })).toEqual([]);
      expect(declaredSkillName(files)).toBe('triagem');
    }
  });
});

describe('renameSkillFiles', () => {
  it('troca só a linha do nome no cabeçalho', () => {
    const files = { 'SKILL.md': '---\r\nname: antiga\r\ndescription: "x"\r\n---\r\nname: do corpo\r\n', 'a.md': 'a' };
    const renamed = renameSkillFiles(files, 'nova');
    expect(renamed).toEqual({ 'SKILL.md': '---\r\nname: "nova"\r\ndescription: "x"\r\n---\r\nname: do corpo\r\n', 'a.md': 'a' });
  });

  it('sem o nome no cabeçalho, não inventa', () => {
    expect(renameSkillFiles({ 'SKILL.md': 'name: solta' }, 'nova')).toBeNull();
    expect(renameSkillFiles({}, 'nova')).toBeNull();
  });
});

describe('storedSkillIssues', () => {
  it('o teto é dos bytes, não dos caracteres', () => {
    const base = newSkillFiles('grande', 'x')['SKILL.md'];
    const codes = (body: string) => storedSkillIssues({ name: 'grande', files: { 'SKILL.md': base + body } }).map((one) => one.code);
    expect(codes('a'.repeat(STORED_SKILL_MAX_BYTES / 2 + 1))).toEqual([]);
    expect(codes('á'.repeat(STORED_SKILL_MAX_BYTES / 2 + 1))).toEqual(['size']);
  });
});

it('um documento torto vira uma skill recusada, e não uma exceção', () => {
  for (const data of [{}, { files: 'x' }, { files: null, name: 3, active: 'true' }]) {
    const skill = readStoredSkill(data);
    expect(skill.active).toBe(false);
    expect(storedSkillIssues(skill).length).toBeGreaterThan(0);
  }
});

it('a comparação de duas versões diz o que foi criado, removido e alterado', () => {
  expect(skillFileChanges({ a: '1', b: '1', c: '1' }, { b: '2', c: '1', d: '1' })).toEqual([
    { path: 'a', kind: 'removed' }, { path: 'b', kind: 'changed' }, { path: 'd', kind: 'added' },
  ]);
});

it('uma versão sob o nome de agora repete a linha atual, sem criar diferença de aspas', () => {
  const file = (line: string, body = 'x') => ({ 'SKILL.md': `---\n${line}\ndescription: "d"\n---\n${body}` });
  expect(underCurrentName(file('name: a'), file('name: a'))).toEqual(file('name: a'));
  expect(underCurrentName(file('name: "antiga"', 'y'), file('name: nova'))).toEqual(file('name: nova', 'y'));
  expect(underCurrentName({ 'SKILL.md': 'torto' }, file('name: nova'))).toEqual({ 'SKILL.md': 'torto' });
});
