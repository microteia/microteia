import type { SkillModuleTemplate } from '../schema/plugin/skill';

/** As skills LIGADAS que não vêm de extensão, já conferidas, e o que a organização desligou das que vêm. */
export interface OrganizationSkills {
  skills: readonly SkillModuleTemplate[];
  /** `<extensão>/<nome>`. */
  disabledExtensionSkills: ReadonlySet<string>;
}

export interface IAgentSkillSource {
  organization(tenantId: string): Promise<OrganizationSkills>;
  /** Só as de `userId`. */
  personal(tenantId: string, userId: string): Promise<readonly SkillModuleTemplate[]>;
}
