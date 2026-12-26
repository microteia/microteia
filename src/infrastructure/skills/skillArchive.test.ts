import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { STORED_SKILL_MAX_BYTES } from '../../domain/schema/agent/agentSkillStore';
import { SKILL_MAX_FILES } from '../../domain/schema/plugin/skill';
import { readSkillArchive, writeSkillArchive } from './skillArchive';

const MAIN = '---\nname: triagem\ndescription: "é"\n---\n';
const zip = (files: Record<string, string | Uint8Array>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) =>
    [path, typeof content === 'string' ? strToU8(content) : content])));
const read = (files: Record<string, string | Uint8Array>) => readSkillArchive('skill.zip', zip(files));
const refusal = (key: string) => `@core.automation/skills.archive.${key}`;

describe('readSkillArchive', () => {
  it('o que se exporta volta igual', () => {
    const files = { 'SKILL.md': MAIN, 'references/regras.md': 'Regra única\r\n' };
    expect(readSkillArchive('x.zip', writeSkillArchive('triagem', files))).toEqual(files);
  });

  it('aceita o conteúdo sem a pasta, o SKILL.md solto e o lixo do sistema operacional', () => {
    expect(read({ 'SKILL.md': MAIN, 'a.md': 'a' })).toEqual({ 'SKILL.md': MAIN, 'a.md': 'a' });
    expect(readSkillArchive('SKILL.md', strToU8(MAIN))).toEqual({ 'SKILL.md': MAIN });
    expect(read({ 't/SKILL.md': MAIN, '__MACOSX/t/._SKILL.md': new Uint8Array([0]), 't/.DS_Store': new Uint8Array([0]) }))
      .toEqual({ 'SKILL.md': MAIN });
  });

  it('caminho que sai da pasta é recusado', () => {
    for (const path of ['../fora.md', 't/../../fora.md', '/etc/x.md', 't\\..\\x.md']) {
      expect(() => read({ 't/SKILL.md': MAIN, [path]: 'x' }), path).toThrow(refusal('path'));
    }
    expect(() => read({ 't/SKILL.md': MAIN, 'outra/x.md': 'x' })).toThrow(refusal('outside'));
  });

  it('os limites de quantidade e de tamanho valem antes de abrir', () => {
    const many = Object.fromEntries(Array.from({ length: SKILL_MAX_FILES }, (_, index) => [`t/f${index}.md`, 'x']));
    expect(() => read({ 't/SKILL.md': MAIN, ...many })).toThrow(refusal('too-many-files'));
    expect(() => read({ 't/SKILL.md': MAIN, 't/x.md': 'a'.repeat(STORED_SKILL_MAX_BYTES) })).toThrow(refusal('too-large'));
    expect(() => readSkillArchive('SKILL.md', new Uint8Array(STORED_SKILL_MAX_BYTES + 1))).toThrow(refusal('too-large'));
  });

  it('binário, duas skills, nenhuma skill e arquivo que não é .zip são recusados', () => {
    expect(() => read({ 't/SKILL.md': MAIN, 't/x.md': new Uint8Array([0xff, 0xfe]) })).toThrow(refusal('not-text'));
    expect(() => read({ 'a/SKILL.md': MAIN, 'b/SKILL.md': MAIN })).toThrow(refusal('many-skills'));
    expect(() => read({ 't/x.md': 'x' })).toThrow(refusal('no-skill-file'));
    expect(() => readSkillArchive('x.zip', strToU8('não é zip'))).toThrow(refusal('unreadable'));
  });
});
