import type { AgentToolDefinition } from '../schema/agent/agentOps';
import { AGENT_TOOLS } from '../schema/agent/agentOps';
import { grants } from '../schema/access/memberPermissions';
import type { AssistantWriteMode } from '../schema/assistant/assistantConversation';

const ATTACH_TOOL_DESCRIPTION =
  'Attach to a record\'s Documents tab a file the person sent in this conversation, exactly as if it had been uploaded '
  + 'in the application. "uploadId" comes from the note of the attached file. The document types accepted are listed by '
  + 'describe_screen under "documents"; an unknown type is refused with the accepted ones. Only screens with a '
  + '"documents" section accept attachments.';

const FILE_NAME_DESCRIPTION = 'A new name for the file, with its extension. Omit it to keep the name it was sent with.';
const UPLOAD_ID_DESCRIPTION = 'The uploadId of the file, from its note in the conversation.';

const SKILL_OFFSET_DESCRIPTION =
  'Where to continue a long file: the "nextOffset" of the previous part. Omit it to read from the start.';

/**
 * A ferramenta como o assistente a vê. `attach_document` pede o arquivo em base64, que um cliente do MCP tem em
 * mãos e um modelo numa conversa não tem como escrever: aqui ele diz QUAL dos arquivos enviados anexar (#162).
 * `get_skill` ganha a continuação de um arquivo longo, que aqui vem em partes (#174).
 * Vale para o que o modelo recebe e para a conferência da chamada, que cobra este mesmo esquema.
 */
export const asAssistantTool = (tool: AgentToolDefinition): AgentToolDefinition => {
  if (tool.name === 'get_skill') {
    const { properties } = tool.inputSchema as { properties: Record<string, unknown> };
    return {
      ...tool,
      inputSchema: { ...tool.inputSchema, properties: { ...properties, offset: { type: 'integer', description: SKILL_OFFSET_DESCRIPTION } } },
    };
  }
  if (tool.name !== 'attach_document') return tool;
  const properties = Object.fromEntries(
    Object.entries((tool.inputSchema as { properties: Record<string, unknown> }).properties)
      .filter(([key]) => key !== 'content' && key !== 'contentType'),
  );
  return {
    ...tool,
    description: ATTACH_TOOL_DESCRIPTION,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...properties,
        fileName: { type: 'string', description: FILE_NAME_DESCRIPTION },
        uploadId: { type: 'string', description: UPLOAD_ID_DESCRIPTION },
      },
      required: ['collection', 'recordId', 'uploadId'],
    },
  };
};

/**
 * As ferramentas que o modelo recebe. Fora as de escrita quando o escritório desligou a escrita, e
 * fora as de permissão FIXA que a pessoa não tem — cada definição custa contexto em toda chamada, e
 * oferecer uma ferramenta que certamente recusa só ensina o modelo a tentar. As de coleção ficam: se
 * a pessoa pode ou não, depende da coleção que o modelo escolher, e a recusa explica. `get_skill` só entra
 * quando há skill ao alcance.
 */
export const assistantTools = (
  permissions: string[],
  writeMode: AssistantWriteMode,
  { hasSkills }: { hasSkills: boolean },
): AgentToolDefinition[] =>
  AGENT_TOOLS.filter((tool) => tool.mcpOnly !== true)
    .filter((tool) => tool.name !== 'get_skill' || hasSkills)
    .filter((tool) => !(tool.writes && writeMode === 'off'))
    .filter((tool) => tool.permission.kind !== 'fixed' || grants(permissions, tool.permission.id))
    .map(asAssistantTool);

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
