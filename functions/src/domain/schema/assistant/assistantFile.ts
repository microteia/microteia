// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/assistant/assistantFile.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import { AGENT_DOCUMENT_MAX_BYTES, AGENT_DOCUMENT_MAX_MB } from '../agent/agentDocument';

/**
 * A foto e o arquivo que a pessoa manda na conversa com o assistente (#162).
 *
 * O arquivo é PASSAGEIRO: serve à conversa, e some com ela ou no prazo. O que precisa ficar é anexado a um
 * registro, por `attach_document` — aí vira documento do registro, com as regras dele.
 */

/**
 * Pasta própria na raiz do bucket, e não debaixo de `tenants/{id}/`: o prazo é cumprido por uma varredura da
 * pasta inteira, e listar uma pasta por escritório custaria uma chamada por escritório a cada hora. Quem apaga
 * um escritório apaga também a parte dele aqui.
 */
export const ASSISTANT_UPLOADS_FOLDER = 'assistantUploads';

export const assistantUploadsPrefix = (tenantId: string, userId?: string): string =>
  `${ASSISTANT_UPLOADS_FOLDER}/${tenantId}/${userId === undefined ? '' : `${userId}/`}`;

export const assistantUploadPath = (tenantId: string, userId: string, uploadId: string): string =>
  `${assistantUploadsPrefix(tenantId, userId)}${uploadId}`;

/** Dias até o arquivo sumir, exista ou não a conversa: ela guarda o nome, e não o conteúdo. */
export const ASSISTANT_UPLOAD_RETENTION_DAYS = 30;

export const ASSISTANT_FILES_PER_QUESTION = 5;

/** O teto do documento de um registro: um arquivo maior não poderia ser anexado depois. */
export const ASSISTANT_FILE_MAX_BYTES = AGENT_DOCUMENT_MAX_BYTES;
export const ASSISTANT_FILE_MAX_MB = AGENT_DOCUMENT_MAX_MB;

/**
 * O lado maior da foto reduzida no aparelho. Os provedores reduzem daí para baixo por conta própria, e acima
 * de 2000 px a Anthropic recusa a imagem quando a conversa tem mais de vinte.
 */
export const ASSISTANT_PHOTO_MAX_EDGE_PX = 2000;

/** Um arquivo da conversa. Só o que o identifica: o conteúdo fica no Storage e é lido a cada pergunta. */
export interface AssistantFilePart {
  type: 'file';
  uploadId: string;
  name: string;
  contentType: string;
  size: number;
}

const UPLOAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Um id fora do formato viraria um caminho no bucket (`../`), e é o servidor que lê por ele. */
export const isAssistantUploadId = (value: unknown): value is string =>
  typeof value === 'string' && UPLOAD_ID.test(value);

/** Os arquivos como vieram no pedido, sem repetir, ou `null` quando a lista não vale. */
export const readAssistantFiles = (raw: unknown): string[] | null => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every(isAssistantUploadId)) return null;
  const ids = [...new Set(raw)];
  return ids.length <= ASSISTANT_FILES_PER_QUESTION ? ids : null;
};

export const isImageContentType = (contentType: string): boolean => contentType.toLowerCase().startsWith('image/');
