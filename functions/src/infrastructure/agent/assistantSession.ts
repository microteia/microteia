import { grants } from '../../domain/schema/access/memberPermissions';
import { PERMISSION_AGENT_SKILLS_PERSONAL } from '../../domain/schema/access';
import type { AssistantSkillCommand } from '../../domain/schema/assistant/assistantConversation';
import { assistantSkillCommands } from '../../domain/services/assistantSkills';
import { reachableSkills, skillSummaries } from './agentSkills';
import type { AgentSession } from './authenticateAgent';

/** A pessoa logada como sessão de agente: sem token, sem teto próprio, com as permissões dela. */
export const assistantSession = (tenantId: string, userId: string, permissions: string[]): AgentSession => ({
  tenantId,
  userId,
  grantId: '',
  grantName: '',
  permissions,
  personalSkills: grants(permissions, PERMISSION_AGENT_SKILLS_PERSONAL),
  ceiling: [],
  expiresAt: null,
  lastUsedAt: null,
  containers: [],
});

/** As skills que esta pessoa teria pelo MCP (#174), pela mesma porta. */
export const assistantSkills = async (session: AgentSession): Promise<AssistantSkillCommand[]> =>
  assistantSkillCommands(skillSummaries(await reachableSkills(session)));
