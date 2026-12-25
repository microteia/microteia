import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { parseSkillFrontmatter } from './skillFrontmatter';

/**
 * O cliente do MCP relê o `SKILL.md` com o parser dele e recusa a skill em qualquer diferença. Por isso
 * a gramática é conferida contra as DUAS versões do YAML, lidas por um parser de verdade, e não contra o
 * que achamos do formato.
 */
const file = (header: string): string => `---\nname: demo\ndescription: "What it does"\n${header}\n---\n\n# Corpo\n`;
const read = (header: string) => {
  const outcome = parseSkillFrontmatter(file(header));
  return outcome.ok ? outcome.frontmatter : null;
};

describe('o cabeçalho que passa é o que todo parser lê igual', () => {
  it.each([
    ['texto simples', 'x: plain text, with (commas) and a/b:c'],
    ['acento', 'x: Atenção à revisão'],
    ['aspas duplas com escape', 'x: "a \\"b\\" \\n c \\u00e9: d # e"'],
    ['aspas simples', "x: 'it''s here'"],
    ['texto que seria outra coisa, entre aspas', 'x: "yes"\nw: "2026-01-02"\nz: "1.0"'],
    ['booleano e inteiro', 'x: true\nw: false\nz: 42'],
    ['lista em bloco', 'x:\n  - one\n  - "two: 2"'],
    ['lista sem recuo maior, em linha', 'x: [one, two]\nw: ["a, b", "c"]\nz: []'],
    ['mapa de um nível', 'metadata:\n  author: someone\n  version: "1.0"'],
    ['bloco literal', 'x: |\n  one\n  two\n\n  three\nw: after'],
    ['bloco literal sem a quebra final', 'x: |-\n  one\n    more\nw: after'],
    ['bloco dobrado', 'x: >\n  one\n  two\n\n  three\nw: after'],
    ['bloco dobrado sem a quebra final', 'x: >-\n  one\n  two'],
    ['comentário e linha vazia', '# a note\n\nx: one'],
  ])('%s', (_name, header) => {
    const text = file(header);
    const yaml = text.slice(4, text.indexOf('\n---\n', 4) + 1);
    const ours = read(header);
    expect(ours).not.toBeNull();
    expect(ours).toEqual(parseYaml(yaml, { version: '1.2' }));
    expect(ours).toEqual(parseYaml(yaml, { version: '1.1' }));
  });

  it('CRLF não muda o que se lê', () => {
    const outcome = parseSkillFrontmatter(file('x: one').replace(/\n/g, '\r\n'));
    expect(outcome).toEqual({ ok: true, frontmatter: { name: 'demo', description: 'What it does', x: 'one' } });
  });
});

describe('o que dois parsers leriam diferente é recusa, com a linha', () => {
  it.each([
    ['yes'], ['null'], ['~'], ['2026-01-02'], ['12:30'], ['0755'], ['1.0'], ['1e3'], ['0x1F'],
    ['a: b'], ['a #b'], ['&anchor'], ['*alias'], ['{ a: 1 }'], ['"aberta'], ['"\\x41"'], ['a --- b'],
    ['Q&A &co'], ['- one'], ['@one'], ['ends with:'], ['one\n  continues'], ['|\n    one\n  less'], ['>\n  one\n    more'],
    [''], ['one\nx: two'], ['one\ny: chave que o YAML 1.1 lê como booleano'],
  ])('x: %s', (value) => {
    const outcome = parseSkillFrontmatter(file(`x: ${value}`));
    expect(outcome.ok).toBe(false);
    if (!outcome.ok && outcome.reason === 'unreadable') expect(outcome.line).toBeGreaterThanOrEqual(4);
  });

  it('sem cabeçalho, sem o fim dele, ou com BOM antes', () => {
    for (const text of ['# Só o corpo', '---\nname: demo\n', `\uFEFF${file('x: one')}`]) {
      expect(parseSkillFrontmatter(text)).toEqual({ ok: false, reason: 'missing', line: 1 });
    }
  });

  it('nome e descrição são obrigatórios, e são texto', () => {
    expect(parseSkillFrontmatter('---\ndescription: a\n---\n')).toMatchObject({ reason: 'name' });
    expect(parseSkillFrontmatter('---\nname: a\n---\n')).toMatchObject({ reason: 'description' });
    expect(parseSkillFrontmatter('---\nname: 12\ndescription: a\n---\n')).toMatchObject({ reason: 'name' });
  });
});
