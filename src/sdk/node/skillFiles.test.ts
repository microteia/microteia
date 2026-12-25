import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import { attachSkills } from './skillFiles';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'skills-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const write = (path: string, content: string | Uint8Array): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};
const pkg = (skills?: unknown): MarketplacePlugin =>
  ({ manifest: { id: 'com.exemplo.x' }, workflows: [], ...(skills === undefined ? {} : { skills }) }) as unknown as MarketplacePlugin;

describe('a pasta skills/ entra no pacote', () => {
  it('sem pasta e sem declaração, o pacote sai o mesmo objeto', () => {
    const input = pkg();
    expect(attachSkills(input, dir)).toBe(input);
  });

  it('cada pasta vira uma skill, com a árvore inteira e sem o que é oculto', () => {
    write('skills/triage/SKILL.md', 'á\r\n');
    write('skills/triage/references/deep/rules.md', 'r');
    write('skills/triage/.DS_Store', 'x');
    write('skills/triage/node_modules/x.js', 'x');
    write('skills/LEIAME.md', 'solto');
    expect(attachSkills(pkg(), dir).skills).toEqual([
      { name: 'triage', files: { 'SKILL.md': 'á\r\n', 'references/deep/rules.md': 'r' } },
    ]);
  });

  it('a declaração acrescenta as permissões, e a pasta não declarada entra assim mesmo', () => {
    write('skills/a/SKILL.md', 'a');
    write('skills/b/SKILL.md', 'b');
    expect(attachSkills(pkg([{ name: 'b', requiredPermissions: ['x.read'] }]), dir).skills).toEqual([
      { name: 'b', requiredPermissions: ['x.read'], files: { 'SKILL.md': 'b' } },
      { name: 'a', files: { 'SKILL.md': 'a' } },
    ]);
  });

  it('declarar uma que não tem pasta é erro, e `files` que contradiz a pasta também', () => {
    expect(() => attachSkills(pkg([{ name: 'a' }]), dir)).toThrow(/no skills\/a\/ folder/);
    write('skills/a/SKILL.md', 'a');
    expect(() => attachSkills(pkg([{ name: 'a', files: { 'SKILL.md': 'z' } }]), dir)).toThrow(/differ/);
    expect(attachSkills(pkg([{ name: 'a', files: { 'SKILL.md': 'a' } }]), dir).skills).toHaveLength(1);
  });

  it('arquivo que não é texto é erro com o nome dele, e o BOM fica para a validação recusar', () => {
    write('skills/a/SKILL.md', new Uint8Array([0xef, 0xbb, 0xbf, 0x61]));
    expect(attachSkills(pkg(), dir).skills?.[0].files['SKILL.md']).toBe('\uFEFFa');
    write('skills/a/logo.png', new Uint8Array([0x89, 0x50, 0xff, 0x00]));
    expect(() => attachSkills(pkg(), dir)).toThrow(/skills\/a\/logo\.png is not UTF-8 text/);
  });
});
