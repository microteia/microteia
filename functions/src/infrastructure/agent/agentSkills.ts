import { createHash } from 'node:crypto';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { grants } from '../../domain/schema/access/memberPermissions';
import type { SkillModuleTemplate } from '../../domain/schema/plugin/skill';
import { SKILL_FILE, skillFileUri, skillFrontmatter } from '../../domain/schema/plugin/skill';
import { getDI } from '../di/container';
import type { AgentSession } from './authenticateAgent';
import type { AgentText } from './agentMessages';
import { agentText } from './agentMessages';

/** Uma skill e de quem ela é. Hoje o dono é sempre uma extensão. */
export interface OwnedSkill {
  owner: string;
  skill: SkillModuleTemplate;
}

/**
 * As skills que ESTE acesso alcança. É a única porta: a lista, a leitura de um arquivo e a ferramenta
 * passam por aqui, e por isso a que a pessoa não alcança responde, em todas, como a que não existe.
 */
export const reachableSkills = async (session: AgentSession): Promise<OwnedSkill[]> =>
  (await getDI().getInstalledExtensionCache().skills(session.tenantId)).filter(({ skill }) =>
    (skill.requiredPermissions ?? []).every((permission) => grants(session.permissions, permission)));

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

export type SkillToolOutcome =
  | { ok: true; value: unknown }
  | { ok: false; error: AgentText };

/**
 * `get_skill`: o mesmo conteúdo para o cliente que não carrega skill do MCP.
 *
 * O nome basta enquanto for único; com duas extensões trazendo o mesmo, a recusa pede `<extensão>/<nome>`
 * em vez de escolher uma — seguir o procedimento errado é pior que perguntar.
 */
export const getSkillForAgent = (
  skills: readonly OwnedSkill[],
  input: Record<string, unknown>,
  catalog: MessageCatalog,
): SkillToolOutcome => {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const path = typeof input.file === 'string' ? input.file.trim() : '';
  const qualified = ({ owner, skill }: OwnedSkill): string => `${owner}/${skill.name}`;
  const refuse = (key: string, params: Record<string, string>): SkillToolOutcome =>
    ({ ok: false, error: agentText(catalog, `@core.access/agent.skill.${key}`, params) });

  if (name === '') {
    return {
      ok: true,
      value: {
        skills: skills.map((one) => ({
          name: one.skill.name,
          extension: one.owner,
          description: skillFrontmatter(one.skill)?.description,
        })),
      },
    };
  }

  const matches = skills.filter((one) => one.skill.name === name || qualified(one) === name);
  if (matches.length === 0) return refuse('not-found', { skill: name });
  if (matches.length > 1) return refuse('ambiguous', { skill: name, options: matches.map(qualified).join(', ') });

  const [{ owner, skill }] = matches;
  const file = path === '' ? SKILL_FILE : path;
  if (!Object.prototype.hasOwnProperty.call(skill.files, file)) {
    return refuse('file-not-found', { skill: name, file, files: Object.keys(skill.files).join(', ') });
  }
  return {
    ok: true,
    value: {
      name: skill.name,
      extension: owner,
      file,
      content: skill.files[file],
      otherFiles: Object.keys(skill.files).filter((one) => one !== file),
    },
  };
};
