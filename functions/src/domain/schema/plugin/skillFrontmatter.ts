// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/plugin/skillFrontmatter.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * O cabeçalho YAML de um `SKILL.md`, lido por uma gramática ESTRITA — e não por uma biblioteca de YAML.
 *
 * O que nos obriga é o contrato do MCP: o servidor manda o cabeçalho já como JSON, e o cliente relê o
 * arquivo com o parser DELE e compara campo a campo; qualquer diferença faz a skill não carregar, sem
 * aviso para ninguém daqui. O YAML tem valores que cada parser lê de um jeito (`yes`, `12:30`, `0755`,
 * `2026-01-02`), então ler "certo" com uma biblioteca não bastaria: ela só concordaria com ela mesma.
 * A saída é aceitar apenas o que TODOS leem igual e recusar o resto na autoria, com a linha.
 *
 * O segundo motivo é o barril do SDK, que não arrasta nada além de `expr-eval`.
 */
export type SkillScalar = string | number | boolean;
export type SkillFrontmatterValue = SkillScalar | SkillScalar[] | Record<string, SkillScalar>;
export type SkillFrontmatter = Record<string, SkillFrontmatterValue> & { name: string; description: string };

export type SkillFrontmatterOutcome =
  | { ok: true; frontmatter: SkillFrontmatter }
  /** `line` conta a partir de 1, no arquivo inteiro. */
  | { ok: false; reason: 'missing' | 'unreadable' | 'name' | 'description'; line: number };

const KEY = /^([A-Za-z][A-Za-z0-9_-]*):(?: +(.*))?$/;
/** Indicadores de YAML. Um texto sem aspas que comece por um deles não é um texto. */
const INDICATOR = /^[-?:,[\]{}#&*!|>'"%@`]/;
/** O que ALGUM parser de YAML (1.1 ou 1.2) lê como outra coisa que não texto. */
const RETYPED_WORD = /^(~|null|true|false|yes|no|on|off|y|n|\.nan|[-+]?\.inf)$/i;
const RETYPED_NUMBER = /^[-+.]?\d[\d_.,:eExXoObBa-fA-F+\-TtZz ]*$/;
const PLAIN_INTEGER = /^(0|[1-9]\d{0,14})$/;
/** Quebra de linha e tabulação passam num texto entre aspas; o resto dos controles, não. */
// eslint-disable-next-line no-control-regex -- a classe de controles é exatamente o que se procura
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2028\u2029\uFEFF]/;

/** O que os clientes do MCP recusam dentro de um valor, mesmo entre aspas. */
const isPortableText = (text: string): boolean =>
  !CONTROL.test(text) && !text.includes('---') && !/(^|\s)&\S/.test(text);

const quoted = (raw: string): string | null => {
  if (raw.startsWith('"')) {
    // Os escapes que o JSON conhece são os que o YAML lê igual; os outros (`\x41`, `\e`) ficam de fora.
    if (!/^"(?:[^"\\]|\\.)*"$/.test(raw)) return null;
    try {
      return JSON.parse(raw) as string;
    } catch {
      return null;
    }
  }
  return /^'(?:[^']|'')*'$/.test(raw) ? raw.slice(1, -1).replace(/''/g, "'") : null;
};

const scalar = (raw: string): SkillScalar | null => {
  if (raw.startsWith('"') || raw.startsWith("'")) {
    const text = quoted(raw);
    return text !== null && isPortableText(text) ? text : null;
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (PLAIN_INTEGER.test(raw)) return Number(raw);
  const ambiguous = raw === ''
    || INDICATOR.test(raw)
    || RETYPED_WORD.test(raw)
    || RETYPED_NUMBER.test(raw)
    || raw.includes(': ') || raw.endsWith(':')
    || raw.includes(' #')
    || raw.includes('\t');
  return ambiguous || !isPortableText(raw) ? null : raw;
};

/** `[a, b]` de textos simples, ou uma lista que também é JSON. */
const inlineList = (raw: string): SkillScalar[] | null => {
  if (raw.includes('"')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.every((one) => typeof one === 'string' && isPortableText(one))
        ? parsed as string[]
        : null;
    } catch {
      return null;
    }
  }
  const inner = raw.slice(1, -1).trim();
  if (inner === '') return [];
  if (/[[\]{}']/.test(inner)) return null;
  const items = inner.split(',').map((one) => scalar(one.trim()));
  return items.every((one) => one !== null) ? items as SkillScalar[] : null;
};

interface Block {
  lines: string[];
  /** Quantas linhas do cabeçalho o bloco ocupou, com as vazias do fim. */
  consumed: number;
}

const indentedBlock = (lines: string[], from: number): Block => {
  const block: string[] = [];
  for (let index = from; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() !== '' && !line.startsWith(' ')) break;
    block.push(line);
  }
  return { lines: block, consumed: block.length };
};

/**
 * `|` e `>`, com ou sem `-`. Fica de fora o que muda de sentido conforme o recuo: linha mais recuada que
 * a primeira num texto dobrado, linha vazia antes do texto, e o `+`.
 */
const blockText = (header: string, block: string[]): string | null => {
  const lines = [...block];
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  if (lines.length === 0 || lines[0].trim() === '') return null;
  const indent = lines[0].length - lines[0].trimStart().length;
  const content: string[] = [];
  for (const line of lines) {
    if (line.trim() === '') {
      content.push('');
      continue;
    }
    if (line.length - line.trimStart().length < indent) return null;
    content.push(line.slice(indent));
  }
  if (content.some((line) => line.includes('\t') || line !== line.trimEnd())) return null;

  const folded = header.startsWith('>');
  if (folded && content.some((line) => line.startsWith(' '))) return null;
  // Dobrado: a quebra simples vira espaço, e N linhas vazias viram N quebras.
  const text = folded
    ? content.join('\n').replace(/\n+/g, (breaks) => (breaks.length === 1 ? ' ' : '\n'.repeat(breaks.length - 1)))
    : content.join('\n');
  if (!isPortableText(text)) return null;
  return header.endsWith('-') ? text : `${text}\n`;
};

const blockCollection = (block: string[]): SkillScalar[] | Record<string, SkillScalar> | null => {
  const lines = block.filter((line) => line.trim() !== '');
  if (lines.length === 0) return null;
  const indent = lines[0].length - lines[0].trimStart().length;
  const entries = lines.map((line) => (line.length - line.trimStart().length === indent ? line.slice(indent).trimEnd() : null));
  if (entries.some((one) => one === null)) return null;

  if (entries.every((one) => (one as string).startsWith('- '))) {
    const items = entries.map((one) => scalar((one as string).slice(2).trim()));
    return items.every((one) => one !== null) ? items as SkillScalar[] : null;
  }
  const map = new Map<string, SkillScalar>();
  for (const entry of entries) {
    const match = KEY.exec(entry as string);
    const value = match?.[2] === undefined ? null : scalar(match[2].trim());
    if (match === null || value === null || RETYPED_WORD.test(match[1]) || map.has(match[1])) return null;
    map.set(match[1], value);
  }
  return Object.fromEntries(map);
};

/** Onde o cabeçalho termina, ou `null` quando o arquivo não começa por um. */
const headerLines = (text: string): string[] | null => {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  return end === -1 ? null : lines.slice(1, end);
};

export const parseSkillFrontmatter = (text: string): SkillFrontmatterOutcome => {
  const lines = headerLines(text);
  if (lines === null) return { ok: false, reason: 'missing', line: 1 };

  const fields = new Map<string, SkillFrontmatterValue>();
  const lineOf = new Map<string, number>();
  for (let index = 0; index < lines.length;) {
    const line = lines[index].trimEnd();
    const unreadable = { ok: false, reason: 'unreadable', line: index + 2 } as const;
    if (line === '' || line.startsWith('#')) {
      index += 1;
      continue;
    }
    const match = KEY.exec(line);
    if (match === null || RETYPED_WORD.test(match[1]) || fields.has(match[1])) return unreadable;

    const raw = (match[2] ?? '').trim();
    const block = indentedBlock(lines, index + 1);
    const hasBlock = block.lines.some((one) => one.trim() !== '');
    let value: SkillFrontmatterValue | null;
    if (/^[|>]-?$/.test(raw)) value = blockText(raw, block.lines);
    else if (raw === '') value = blockCollection(block.lines);
    // Um texto que continua na linha de baixo é YAML válido, e é onde os parsers mais divergem.
    else if (hasBlock) value = null;
    else value = raw.startsWith('[') && raw.endsWith(']') ? inlineList(raw) : scalar(raw);
    if (value === null) return unreadable;

    fields.set(match[1], value);
    lineOf.set(match[1], index + 2);
    index += 1 + (hasBlock ? block.consumed : 0);
  }

  for (const key of ['name', 'description'] as const) {
    const value = fields.get(key);
    if (typeof value !== 'string' || value.trim() === '') return { ok: false, reason: key, line: lineOf.get(key) ?? 1 };
  }
  return { ok: true, frontmatter: Object.fromEntries(fields) as SkillFrontmatter };
};
