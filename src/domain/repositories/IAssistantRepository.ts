import type {
  AssistantConversationRecord,
  AssistantMessageRecord,
  AssistantSkillCommand,
  AssistantStreamChunk,
  AssistantTurnRequest,
  AssistantTurnResult,
} from '../schema/assistant/assistantConversation';

export interface AssistantConversation extends AssistantConversationRecord {
  id: string;
}

/** Um arquivo a caminho da conversa, já na forma em que será guardado. */
export interface AssistantFileUpload {
  uploadId: string;
  name: string;
  contentType: string;
  content: Blob;
}

export interface IAssistantRepository {
  /** As conversas da pessoa, mais recente primeiro. */
  subscribeConversations(
    tenantId: string,
    userId: string,
    limit: number,
    onChange: (conversations: AssistantConversation[]) => void,
  ): () => void;
  /** As últimas `limit` mensagens de uma conversa, em ordem. */
  subscribeMessages(
    tenantId: string,
    conversationId: string,
    limit: number,
    onChange: (messages: AssistantMessageRecord[]) => void,
  ): () => void;
  /** Uma pergunta, com os pedaços entregues a `onChunk` enquanto chegam. Abortar o sinal só deixa de ouvir: quem para é `stopTurn`. */
  sendTurn(
    request: AssistantTurnRequest,
    onChunk: (chunk: AssistantStreamChunk) => void,
    signal: AbortSignal,
  ): Promise<AssistantTurnResult>;
  /** Pede ao servidor que pare a pergunta em andamento. Não espera ela terminar. */
  stopTurn(tenantId: string, conversationId: string): Promise<void>;
  /** As skills que a pessoa pode chamar com `/`, na forma em que as chama. */
  listSkills(tenantId: string): Promise<AssistantSkillCommand[]>;
  renameConversation(tenantId: string, conversationId: string, title: string): Promise<void>;
  deleteConversation(tenantId: string, conversationId: string): Promise<void>;
  /** Envia um arquivo para a pasta da pessoa. `onProgress` recebe de 0 a 1; abortar o sinal cancela o envio. */
  uploadFile(
    tenantId: string,
    userId: string,
    file: AssistantFileUpload,
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
  ): Promise<void>;
  /** Apaga um arquivo enviado que a pessoa desistiu de mandar. */
  discardFile(tenantId: string, userId: string, uploadId: string): Promise<void>;
}
