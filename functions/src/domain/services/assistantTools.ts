import type { AgentToolDefinition } from '../schema/agent/agentOps';
import { AGENT_TOOLS } from '../schema/agent/agentOps';
import { grants } from '../schema/access/memberPermissions';
import type { AssistantWriteMode } from '../schema/assistant/assistantConversation';

/**
 * As ferramentas que o modelo recebe. Fora as de escrita quando o escritório desligou a escrita, e
 * fora as de permissão FIXA que a pessoa não tem — cada definição custa contexto em toda chamada, e
 * oferecer uma ferramenta que certamente recusa só ensina o modelo a tentar. As de coleção ficam: se
 * a pessoa pode ou não, depende da coleção que o modelo escolher, e a recusa explica.
 */
export const assistantTools = (permissions: string[], writeMode: AssistantWriteMode): AgentToolDefinition[] =>
  AGENT_TOOLS.filter((tool) => tool.mcpOnly !== true)
    .filter((tool) => !(tool.writes && writeMode === 'off'))
    .filter((tool) => tool.permission.kind !== 'fixed' || grants(permissions, tool.permission.id));

/** Só `confirm` pede decisão, e só para o que grava. */
export const toolNeedsApproval = (tool: AgentToolDefinition | null, writeMode: AssistantWriteMode): boolean =>
  writeMode === 'confirm' && tool?.writes === true;

/**
 * O container de trabalho do turno (#111) entra na chamada que o OMITE, e só nas ferramentas que o
 * aceitam. A chave presente — outro id, ou `""` para "todos os meus" — é a decisão do modelo e passa
 * intacta: é assim que a pessoa pergunta pelo container B enquanto trabalha no A.
 */
export const withWorkingContainer = (
  tool: AgentToolDefinition | null,
  input: Record<string, unknown>,
  container: string | null,
): Record<string, unknown> => {
  if (container === null || tool === null || Object.prototype.hasOwnProperty.call(input, 'container')) return input;
  const properties = (tool.inputSchema as { properties?: Record<string, unknown> }).properties;
  return properties && Object.prototype.hasOwnProperty.call(properties, 'container') ? { ...input, container } : input;
};
