// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/agent/agentSkillStore.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/agent/agentSkillStore.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { canonicalJson } from '../contentFingerprint';
import type { SkillIssue, SkillModuleTemplate } from '../plugin/skill';
import { SKILL_FILE, skillIssues } from '../plugin/skill';
import { parseSkillFrontmatter } from '../plugin/skillFrontmatter';

/**
 * As skills que não vêm de extensão (#174, fase 2): as da ORGANIZAÇÃO, que valem para os membros, e as
 * PESSOAIS, que só o dono vê — e que só chegam aos agentes que ele conectou.
 *
 * O nome não é `skills` porque uma tela É uma coleção, e reservar uma palavra comum derrubaria a tela que
 * algum escritório já tenha com ela.
 */
export const AGENT_SKILLS_COLLECTION = 'agentSkills';
/**
 * Coleção própria, e não um campo de visibilidade, pelo motivo de `personalReports`: a regra do Firestore não
 * filtra, e a lista das da organização seria recusada por causa de uma pessoal.
 */
export const PERSONAL_AGENT_SKILLS_COLLECTION = 'personalAgentSkills';

/** `settings/agentSkills`: as skills de EXTENSÃO que a organização desligou. */
export const AGENT_SKILL_SETTINGS_DOC = 'agentSkills';

/**
 * O dono na URI e em `<dono>/<nome>`. Id de extensão sempre tem ponto (`isValidPluginId`), então nenhum dos
 * dois colide com uma.
 */
export const ORGANIZATION_SKILL_OWNER = 'organization';
export const PERSONAL_SKILL_OWNER = 'personal';

/** Um documento do Firestore vai até 1 MiB, e o texto é quase todo ele. É também o teto de um pacote. */
export const STORED_SKILL_MAX_BYTES = 800 * 1024;

export interface StoredSkill extends SkillModuleTemplate {
  /** Desligada, ela fica guardada e nenhum agente a recebe. É como toda skill nasce. */
  active: boolean;
}

/**
 * O id da pessoal: uma por nome e por pessoa, e a regra o confere contra quem grava. O da organização é o
 * próprio nome.
 */
export const personalSkillId = (userId: string, name: string): string => `${userId}_${name}`;

/** Como a skill de uma extensão é apontada na lista das desligadas. */
export const extensionSkillKey = (pluginId: string, name: string): string => `${pluginId}/${name}`;

export const readDisabledExtensionSkills = (data: Record<string, unknown> | undefined): string[] =>
  Array.isArray(data?.disabled) ? data.disabled.filter((one): one is string => typeof one === 'string') : [];

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];

/** O documento como ele está gravado — sem conferir. Quem serve ou liga pergunta a `storedSkillIssues`. */
export const readStoredSkill = (data: Record<string, unknown>): StoredSkill => {
  const requiredPermissions = strings(data.requiredPermissions);
  return {
    name: typeof data.name === 'string' ? data.name : '',
    ...(requiredPermissions.length > 0 ? { requiredPermissions } : {}),
    files: typeof data.files === 'object' && data.files !== null && !Array.isArray(data.files)
      ? data.files as Record<string, string>
      : {},
    active: data.active === true,
  };
};

export const skillBytes = (files: Record<string, string>): number => {
  const encoder = new TextEncoder();
  return Object.entries(files)
    .reduce((total, [path, text]) => total + encoder.encode(path).length + encoder.encode(String(text)).length, 0);
};

export type StoredSkillIssue = SkillIssue | { code: 'size'; skill: string };

/** Tudo o que impede uma skill da organização ou pessoal de ser servida. A pergunta é a mesma nas duas pontas. */
export const storedSkillIssues = (skill: SkillModuleTemplate): StoredSkillIssue[] => [
  ...skillIssues(skill),
  ...(skillBytes(skill.files) > STORED_SKILL_MAX_BYTES ? [{ code: 'size' as const, skill: skill.name }] : []),
];

/** O nome que o `SKILL.md` declara, ou `null`. É ele que manda: o cliente recusa a skill que diga outro. */
export const declaredSkillName = (files: Record<string, string>): string | null => {
  const outcome = parseSkillFrontmatter(files[SKILL_FILE] ?? '');
  return outcome.ok ? outcome.frontmatter.name : null;
};

/** O `SKILL.md` de uma skill nova. As aspas são do JSON, que todo parser de YAML lê igual. */
export const newSkillFiles = (name: string, description: string): Record<string, string> => ({
  [SKILL_FILE]: `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description.replace(/\s+/g, ' ').trim())}\n---\n\n`,
});

/** A linha do nome no cabeçalho; `-1` quando ele não está numa linha só. */
const nameLineOf = (lines: readonly string[]): number => {
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
  return lines.findIndex((line, index) => index > 0 && index < end && /^name:/.test(line));
};

const withNameLine = (files: Record<string, string>, nameLine: string): Record<string, string> | null => {
  const lines = (files[SKILL_FILE] ?? '').split('\n');
  const at = nameLineOf(lines);
  if (at === -1) return null;
  lines[at] = `${nameLine}${lines[at].endsWith('\r') ? '\r' : ''}`;
  return { ...files, [SKILL_FILE]: lines.join('\n') };
};

/**
 * Os arquivos com outro nome no cabeçalho — a cópia de uma skill. Só a linha do nome muda; `null` quando ele
 * não está numa linha só, e aí quem copia mantém o nome.
 */
export const renameSkillFiles = (files: Record<string, string>, name: string): Record<string, string> | null => {
  const renamed = withNameLine(files, `name: ${JSON.stringify(name)}`);
  return renamed && declaredSkillName(renamed) === name ? renamed : null;
};

/**
 * Os arquivos de uma versão com o nome que a skill tem AGORA: comparar ou restaurar não desfaz uma troca de
 * nome. A linha é a do texto atual, letra por letra — reescrevê-la mostraria uma diferença só de aspas.
 */
export const underCurrentName = (files: Record<string, string>, current: Record<string, string>): Record<string, string> => {
  const lines = (current[SKILL_FILE] ?? '').split('\n');
  const at = nameLineOf(lines);
  return (at === -1 ? null : withNameLine(files, lines[at].trimEnd())) ?? files;
};

/** `<coleção da skill>/{id}/versions/{versão}` — imutável; só o servidor grava (#176). */
export const AGENT_SKILL_VERSIONS_SUBCOLLECTION = 'versions';

/** Uma skill chega a 800 KB, e o histórico dela não tem por que crescer sem fim. */
export const AGENT_SKILL_VERSIONS_MAX = 50;

/** O que é a SKILL, e não o estado dela: ligar e desligar não é editar. */
export interface SkillContent {
  files: Record<string, string>;
  requiredPermissions: string[];
}

export interface SkillVersion extends SkillContent {
  id: string;
  savedAt: Date;
  /** Vazio quando quem salvou não tem perfil. */
  savedByName: string;
}

export const skillContentOf = (data: Record<string, unknown>): SkillContent => {
  const { files, requiredPermissions = [] } = readStoredSkill(data);
  return { files, requiredPermissions };
};

/** A ordem das permissões não muda a quem a skill chega, e a dos arquivos o Firestore não guarda. */
export const sameSkillContent = (left: SkillContent, right: SkillContent): boolean =>
  canonicalJson(left.files) === canonicalJson(right.files)
  && canonicalJson([...left.requiredPermissions].sort()) === canonicalJson([...right.requiredPermissions].sort());

export interface SkillFileChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
}

/** Os arquivos que mudaram de `before` para `after`. */
export const skillFileChanges = (before: Record<string, string>, after: Record<string, string>): SkillFileChange[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((path): SkillFileChange[] => {
    if (before[path] === after[path]) return [];
    return [{ path, kind: before[path] === undefined ? 'added' : after[path] === undefined ? 'removed' : 'changed' }];
  });
