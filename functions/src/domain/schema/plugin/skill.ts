// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/plugin/skill.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { SkillFrontmatter } from './skillFrontmatter';
import { parseSkillFrontmatter } from './skillFrontmatter';

/**
 * Uma SKILL: a pasta de texto que ensina a um agente de IA como um trabalho é feito aqui (#174).
 *
 * Viaja no pacote como `backendSource`: um mapa de caminho para conteúdo. O kernel não a interpreta e
 * nada dela roda no servidor — ela chega ao agente que o escritório conectou, pelo MCP de execução.
 *
 * **Uma skill não concede nada.** Ela orienta; cada ferramenta que o agente chama continua cobrada como
 * sempre. `requiredPermissions` só decide a quem ela é OFERECIDA, e segue a convenção das contribuições
 * de tela: todas são exigidas, e ausente quer dizer "todo acesso".
 */
export interface SkillModuleTemplate {
  /** O nome da pasta — e o `name` do cabeçalho do `SKILL.md`, que tem de ser igual. */
  name: string;
  requiredPermissions?: string[];
  /** Caminho relativo à pasta da skill -> conteúdo. Só texto. */
  files: Record<string, string>;
}

export const SKILL_FILE = 'SKILL.md';

/** O primeiro contrato que serve `skills`. Um kernel anterior instala o pacote e as ignora, calado. */
export const SKILLS_SINCE_KERNEL = '2.188.0';

/** Os tetos dos clientes: a lista de um servidor, os arquivos de uma skill, o cabeçalho como JSON. */
export const SKILLS_PER_PACKAGE_MAX = 100;
export const SKILL_MAX_FILES = 512;
export const SKILL_FRONTMATTER_MAX_BYTES = 32 * 1024;
const SKILL_NAME_MAX_LENGTH = 64;
const SKILL_DESCRIPTION_MAX_LENGTH = 1024;
/** Dez segmentos e 400 bytes com a pasta da skill, menos o dono, que nós pomos na frente. */
const SKILL_PATH_MAX_SEGMENTS = 8;
const SKILL_PATH_MAX_LENGTH = 200;

/** Um cliente que recebe esta esconde TODAS as skills do servidor. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(['anthropic-skills']);

export const isSkillName = (name: string): boolean =>
  name.length <= SKILL_NAME_MAX_LENGTH && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && !RESERVED_NAMES.has(name);

/**
 * Só o que atravessa os três lugares por onde o caminho passa: o disco do autor, a chave de um mapa do
 * Firestore (que recusa `__x__`) e uma URI, sem precisar de escape em nenhum.
 */
export const isSkillFilePath = (path: string): boolean => {
  if (path.length > SKILL_PATH_MAX_LENGTH || /^__.*__$/.test(path)) return false;
  const segments = path.split('/');
  return segments.length <= SKILL_PATH_MAX_SEGMENTS
    && segments.every((segment) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(segment));
};

/** Texto que sai em UTF-8 igual ao que entrou: sem NUL e sem metade de um par substituto. */
export const isSkillText = (content: unknown): content is string =>
  typeof content === 'string' && !content.includes('\u0000') && !/[\uD800-\uDFFF]/u.test(content);

export type SkillIssueCode =
  | 'shape'
  | 'too-many'
  | 'duplicate'
  | 'name'
  | 'permissions'
  | 'no-skill-file'
  | 'too-many-files'
  | 'path'
  | 'text'
  | 'frontmatter-missing'
  | 'frontmatter'
  | 'frontmatter-name'
  | 'description'
  | 'frontmatter-size';

export interface SkillIssue {
  code: SkillIssueCode;
  skill: string;
  path?: string;
  line?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const frontmatterIssues = (skill: string, text: string): SkillIssue[] => {
  const outcome = parseSkillFrontmatter(text);
  if (!outcome.ok) {
    if (outcome.reason === 'missing') return [{ code: 'frontmatter-missing', skill }];
    if (outcome.reason === 'unreadable') return [{ code: 'frontmatter', skill, line: outcome.line }];
    return [{ code: outcome.reason === 'name' ? 'frontmatter-name' : 'description', skill }];
  }
  const { frontmatter } = outcome;
  const issues: SkillIssue[] = [];
  if (frontmatter.name !== skill) issues.push({ code: 'frontmatter-name', skill });
  if (frontmatter.description.length > SKILL_DESCRIPTION_MAX_LENGTH) issues.push({ code: 'description', skill });
  if (JSON.stringify(frontmatter).length > SKILL_FRONTMATTER_MAX_BYTES) issues.push({ code: 'frontmatter-size', skill });
  return issues;
};

/** Os problemas de UMA skill. O servidor também pergunta isto: a que não passa não é servida. */
export const skillIssues = (value: unknown): SkillIssue[] => {
  if (!isRecord(value) || typeof value.name !== 'string') return [{ code: 'shape', skill: '?' }];
  const { name: skill, files, requiredPermissions } = value;
  if (!isSkillName(skill)) return [{ code: 'name', skill }];
  if (!isRecord(files)) return [{ code: 'shape', skill }];

  const issues: SkillIssue[] = [];
  if (
    requiredPermissions !== undefined
    && !(Array.isArray(requiredPermissions) && requiredPermissions.every((one) => typeof one === 'string' && one.trim() !== ''))
  ) issues.push({ code: 'permissions', skill });

  const entries = Object.entries(files);
  if (entries.length > SKILL_MAX_FILES) issues.push({ code: 'too-many-files', skill });
  for (const [path, content] of entries) {
    if (!isSkillFilePath(path)) issues.push({ code: 'path', skill, path });
    else if (!isSkillText(content)) issues.push({ code: 'text', skill, path });
  }

  const main = files[SKILL_FILE];
  if (typeof main !== 'string') issues.push({ code: 'no-skill-file', skill });
  else issues.push(...frontmatterIssues(skill, main));
  return issues;
};

export const skillsIssues = (skills: unknown): SkillIssue[] => {
  if (skills === undefined) return [];
  if (!Array.isArray(skills)) return [{ code: 'shape', skill: '?' }];
  const issues = skills.flatMap(skillIssues);
  if (skills.length > SKILLS_PER_PACKAGE_MAX) issues.push({ code: 'too-many', skill: String(skills.length) });
  const seen = new Set<string>();
  for (const one of skills as unknown[]) {
    const name = isRecord(one) && typeof one.name === 'string' ? one.name : null;
    if (name === null) continue;
    if (seen.has(name)) issues.push({ code: 'duplicate', skill: name });
    seen.add(name);
  }
  return issues;
};

/** O cabeçalho de uma skill já conferida. */
export const skillFrontmatter = (skill: SkillModuleTemplate): SkillFrontmatter | null => {
  const outcome = parseSkillFrontmatter(skill.files[SKILL_FILE] ?? '');
  return outcome.ok ? outcome.frontmatter : null;
};

/**
 * `skill://<dono>/<nome>/<arquivo>`. O dono é o id da extensão, e é ele que deixa duas extensões terem
 * uma skill de mesmo nome sem que uma tome o lugar da outra.
 */
export const skillFileUri = (owner: string, skill: string, path: string): string =>
  `skill://${owner}/${skill}/${path}`;
