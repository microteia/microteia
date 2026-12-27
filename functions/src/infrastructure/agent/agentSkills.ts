import { createHash } from 'node:crypto';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { grants } from '../../domain/schema/access/memberPermissions';
import {
  ORGANIZATION_SKILL_OWNER,
  PERSONAL_SKILL_OWNER,
  extensionSkillKey,
} from '../../domain/schema/agent/agentSkillStore';
import type { SkillModuleTemplate } from '../../domain/schema/plugin/skill';
import { SKILL_FILE, skillFileUri, skillFrontmatter } from '../../domain/schema/plugin/skill';
import type { AssistantSkillSummary } from '../../domain/services/assistantSkills';
import { getDI } from '../di/container';
import type { AgentSession } from './authenticateAgent';
import type { AgentText } from './agentMessages';
import { agentText } from './agentMessages';

/** Uma skill e de quem ela é: o id de uma extensão, `organization` ou `personal`. */
export interface OwnedSkill {
  owner: string;
  skill: SkillModuleTemplate;
}

/**
 * As skills que ESTE acesso alcança. É a única porta: a lista, a leitura de um arquivo e a ferramenta
 * passam por aqui, e por isso a que a pessoa não alcança responde, em todas, como a que não existe.
 *
 * A ordem é de quem está mais perto da pessoa, porque o cliente lê só as primeiras cem de um servidor.
 */
export const reachableSkills = async (session: AgentSession): Promise<OwnedSkill[]> => {
  const { tenantId, userId, permissions } = session;
  const source = getDI().getAgentSkillSource();
  const [personal, organization, extensions] = await Promise.all([
    session.personalSkills ? source.personal(tenantId, userId) : [],
    source.organization(tenantId),
    getDI().getInstalledExtensionCache().skills(tenantId),
  ]);
  return [
    ...personal.map((skill) => ({ owner: PERSONAL_SKILL_OWNER, skill })),
    ...organization.skills.map((skill) => ({ owner: ORGANIZATION_SKILL_OWNER, skill })),
    ...extensions.filter(({ owner, skill }) =>
      !organization.disabledExtensionSkills.has(extensionSkillKey(owner, skill.name))),
  ].filter(({ skill }) => (skill.requiredPermissions ?? []).every((permission) => grants(permissions, permission)));
};

/** O resumo e o tamanho dos BYTES que `resources/read` entrega: o cliente confere os dois. */
const resourceOf = (uri: string, content: string): Record<string, unknown> => {
  const bytes = Buffer.from(content, 'utf8');
  return { uri, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, size: bytes.length };
};

/** A entrada de `skills/list` e `skills/get`. */
export const skillEntry = ({ owner, skill }: OwnedSkill): Record<string, unknown> => ({
  uri: skillFileUri(owner, skill.name, SKILL_FILE),
  frontmatter: skillFrontmatter(skill),
  resources: Object.entries(skill.files).map(([path, content]) =>
    resourceOf(skillFileUri(owner, skill.name, path), content)),
});

/** As skills como o assistente as anuncia, ao modelo e na tela. */
export const skillSummaries = (skills: readonly OwnedSkill[]): AssistantSkillSummary[] =>
  skills.map(({ owner, skill }) => ({ owner, name: skill.name, description: skillFrontmatter(skill)?.description.trim() ?? '' }));

export const findSkillByUri = (skills: readonly OwnedSkill[], uri: string): OwnedSkill | null =>
  skills.find(({ owner, skill }) => skillFileUri(owner, skill.name, SKILL_FILE) === uri) ?? null;

const mimeTypeOf = (path: string): string => {
  if (path.endsWith('.md')) return 'text/markdown';
  return path.endsWith('.json') ? 'application/json' : 'text/plain';
};

/** Um arquivo de skill como conteúdo de `resources/read`, ou `null` quando ninguém o serve. */
export const readSkillFile = (skills: readonly OwnedSkill[], uri: string): Record<string, unknown> | null => {
  for (const { owner, skill } of skills) {
    for (const [path, text] of Object.entries(skill.files)) {
      if (skillFileUri(owner, skill.name, path) === uri) return { uri, mimeType: mimeTypeOf(path), text };
    }
  }
  return null;
};

const qualifiedName = ({ owner, skill }: OwnedSkill): string => `${owner}/${skill.name}`;

/** O cliente corta orientação longa, e o corte cairia no meio de um nome. */
export const SKILL_INSTRUCTIONS_MAX_LENGTH = 1200;

/**
 * A orientação da conexão (#175): quem abre pela revisão antiga não pergunta por skill, e quem carrega
 * ferramenta sob demanda só vê o NOME de `get_skill`, nunca a descrição. Sem este texto o agente improvisa
 * a rotina e ninguém percebe.
 *
 * Só os NOMES, que têm formato validado. A descrição é texto livre do autor da extensão, e aqui ela
 * falaria ao modelo com a voz do servidor.
 */
export const skillInstructions = (skills: readonly OwnedSkill[]): string | undefined => {
  if (skills.length === 0) return undefined;
  const times = new Map<string, number>();
  for (const { skill } of skills) times.set(skill.name, (times.get(skill.name) ?? 0) + 1);
  const names = skills
    .map((one) => (times.get(one.skill.name) === 1 ? one.skill.name : qualifiedName(one)))
    .sort();

  const intro = 'This organization has skills: written procedures that say how a routine is carried out here. '
    + 'Before starting a routine, check whether one of them covers it. If it does and you have not loaded it yet, '
    + 'read it with the get_skill tool and follow it instead of working the routine out by yourself. '
    + 'If you cannot read it, say so before changing any data. Skills: ';
  const more = ', and others (call get_skill without a name to list them all)';

  let listed = '';
  for (const [index, name] of names.entries()) {
    const next = index === 0 ? name : `${listed}, ${name}`;
    const tail = index === names.length - 1 ? '.' : `${more}.`;
    if (intro.length + next.length + tail.length > SKILL_INSTRUCTIONS_MAX_LENGTH) return `${intro}${listed}${more}.`;
    listed = next;
  }
  return `${intro}${listed}.`;
};

/** O pedaço de um arquivo que cabe numa resposta, medido como ele viaja: em JSON, com aspas e quebras escapadas. */
const partOf = (text: string, offset: number, maxChars: number): { content: string; nextOffset?: number } => {
  let end = Math.min(text.length, offset + maxChars);
  while (JSON.stringify(text.slice(offset, end)).length > maxChars + 2) end = offset + Math.floor((end - offset) * 0.9);
  // Entre as duas metades de um emoji, a parte terminaria num caractere que não existe.
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
  return { content: text.slice(offset, end), ...(end < text.length ? { nextOffset: end } : {}) };
};

export type SkillToolOutcome =
  | { ok: true; value: unknown }
  | { ok: false; error: AgentText };

/**
 * `get_skill`: o mesmo conteúdo para o cliente que não carrega skill do MCP.
 *
 * O nome basta enquanto for único; com o mesmo em dois donos, a recusa pede `<dono>/<nome>`
 * em vez de escolher uma — seguir o procedimento errado é pior que perguntar.
 */
export const getSkillForAgent = (
  skills: readonly OwnedSkill[],
  input: Record<string, unknown>,
  catalog: MessageCatalog,
  /** O assistente recebe um arquivo longo em partes; o cliente do MCP, inteiro. */
  partMaxChars?: number,
): SkillToolOutcome => {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const path = typeof input.file === 'string' ? input.file.trim() : '';
  const refuse = (key: string, params: Record<string, string>): SkillToolOutcome =>
    ({ ok: false, error: agentText(catalog, `@core.access/agent.skill.${key}`, params) });

  if (name === '') {
    return {
      ok: true,
      value: {
        skills: skills.map((one) => ({
          name: one.skill.name,
          owner: one.owner,
          description: skillFrontmatter(one.skill)?.description,
        })),
      },
    };
  }

  const matches = skills.filter((one) => one.skill.name === name || qualifiedName(one) === name);
  if (matches.length === 0) return refuse('not-found', { skill: name });
  if (matches.length > 1) return refuse('ambiguous', { skill: name, options: matches.map(qualifiedName).join(', ') });

  const [{ owner, skill }] = matches;
  const file = path === '' ? SKILL_FILE : path;
  if (!Object.prototype.hasOwnProperty.call(skill.files, file)) {
    return refuse('file-not-found', { skill: name, file, files: Object.keys(skill.files).join(', ') });
  }
  const text = skill.files[file];
  const offset = typeof input.offset === 'number' ? Math.min(Math.max(0, Math.floor(input.offset)), text.length) : 0;
  return {
    ok: true,
    value: {
      name: skill.name,
      owner,
      file,
      ...(partMaxChars === undefined ? { content: text } : partOf(text, offset, partMaxChars)),
      otherFiles: Object.keys(skill.files).filter((one) => one !== file),
    },
  };
};
