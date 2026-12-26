// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginSkills.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import type { StoredSkillIssue } from '../../schema/agent/agentSkillStore';
import { STORED_SKILL_MAX_BYTES } from '../../schema/agent/agentSkillStore';
import type { SkillIssue, SkillIssueCode } from '../../schema/plugin/skill';
import {
  SKILL_MAX_FILES,
  SKILLS_PER_PACKAGE_MAX,
  SKILLS_SINCE_KERNEL,
  skillsIssues,
} from '../../schema/plugin/skill';
import type { LocalizedIssue } from './pluginReferences';

const ISSUE_MESSAGE: Record<SkillIssueCode, string> = {
  shape: '@core.marketplace/issue.skill.shape',
  'too-many': '@core.marketplace/issue.skill.too-many',
  duplicate: '@core.marketplace/issue.skill.duplicate',
  name: '@core.marketplace/issue.skill.name',
  permissions: '@core.marketplace/issue.skill.permissions',
  'no-skill-file': '@core.marketplace/issue.skill.no-skill-file',
  'too-many-files': '@core.marketplace/issue.skill.too-many-files',
  path: '@core.marketplace/issue.skill.path',
  text: '@core.marketplace/issue.skill.text',
  'frontmatter-missing': '@core.marketplace/issue.skill.frontmatter-missing',
  frontmatter: '@core.marketplace/issue.skill.frontmatter',
  'frontmatter-name': '@core.marketplace/issue.skill.frontmatter-name',
  description: '@core.marketplace/issue.skill.description',
  'frontmatter-size': '@core.marketplace/issue.skill.frontmatter-size',
};

const LIMIT: Partial<Record<SkillIssueCode, number>> = {
  'too-many': SKILLS_PER_PACKAGE_MAX,
  'too-many-files': SKILL_MAX_FILES,
};

const localized = (issue: SkillIssue, message = ISSUE_MESSAGE[issue.code]): LocalizedIssue => ({
  message,
  messageParams: {
    skill: issue.skill,
    ...(issue.path !== undefined ? { path: issue.path } : {}),
    ...(issue.line !== undefined ? { line: String(issue.line) } : {}),
    ...(LIMIT[issue.code] !== undefined ? { limit: String(LIMIT[issue.code]) } : {}),
  },
});

/** Os mesmos problemas numa skill escrita na tela, onde não há pasta de que falar. */
export const storedSkillMessages = (issues: readonly StoredSkillIssue[]): LocalizedIssue[] =>
  issues.map((issue) => {
    if (issue.code === 'size') {
      return {
        message: '@core.automation/skills.issue.size',
        messageParams: { limit: String(STORED_SKILL_MAX_BYTES / 1024) },
      };
    }
    if (issue.code === 'frontmatter-name') return localized(issue, '@core.automation/skills.issue.name');
    if (issue.code === 'no-skill-file') return localized(issue, '@core.automation/skills.issue.no-skill-file');
    return localized(issue);
  });

/** As skills que o pacote traz — ver `SkillModuleTemplate`. */
export const packageSkillIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const issues = skillsIssues(pkg.skills).map((issue) => localized(issue));
  const bringsSkills = Array.isArray(pkg.skills) && pkg.skills.length > 0;
  if (!bringsSkills || rangeExcludesBelow(pkg.manifest?.kernel ?? '', SKILLS_SINCE_KERNEL)) return issues;
  // Num kernel anterior o pacote instalaria e nenhum agente veria a skill, sem erro em lugar nenhum.
  return [...issues, { message: '@core.marketplace/issue.skill.kernel', messageParams: { minimum: SKILLS_SINCE_KERNEL } }];
};
