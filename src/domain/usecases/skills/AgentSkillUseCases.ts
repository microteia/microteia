import { LocalizedError } from '../../errors/LocalizedError';
import type { IAgentSkillRepository, StoredSkillOrigin } from '../../repositories/IAgentSkillRepository';
import type { StoredSkill } from '../../schema/agent/agentSkillStore';
import { storedSkillIssues } from '../../schema/agent/agentSkillStore';
import { storedSkillMessages } from '../plugins/pluginSkills';

export type SaveAgentSkillUseCase = {
  execute: (
    tenantId: string,
    origin: StoredSkillOrigin,
    userId: string,
    skill: StoredSkill,
    options?: { previousName?: string; replace?: boolean },
  ) => Promise<void>;
};

/**
 * A porta de toda gravação — criar, editar, copiar e importar. A skill malformada não é guardada: o servidor
 * não a serviria, e quem a escreveu não saberia por quê.
 */
export const makeSaveAgentSkillUseCase = (repo: IAgentSkillRepository): SaveAgentSkillUseCase => ({
  execute: async (tenantId, origin, userId, skill, options) => {
    const [issue] = storedSkillMessages(storedSkillIssues(skill));
    if (issue) throw new LocalizedError(issue.message, issue.messageParams);
    await repo.save(tenantId, origin, userId, skill, options);
  },
});
