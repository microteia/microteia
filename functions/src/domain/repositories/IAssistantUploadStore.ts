/** O que se sabe de um arquivo enviado sem ler o conteúdo. */
export interface AssistantUpload {
  uploadId: string;
  name: string;
  contentType: string;
  size: number;
}

/** Os arquivos que as pessoas enviam ao assistente (#162). Sempre pela pasta de UMA pessoa num escritório. */
export interface IAssistantUploadStore {
  /** `null` = não existe: nunca foi enviado, é de outra pessoa, ou o prazo já o levou. */
  find(tenantId: string, userId: string, uploadId: string): Promise<AssistantUpload | null>;
  read(tenantId: string, userId: string, uploadId: string): Promise<Buffer | null>;
  remove(tenantId: string, userId: string, uploadIds: readonly string[]): Promise<void>;
  removeAllOf(tenantId: string, userId: string): Promise<void>;
  /** Apaga o que foi enviado antes de `before`, enquanto `hasTime` disser que dá. Devolve quantos. */
  purgeSentBefore(before: Date, hasTime: () => boolean): Promise<{ deleted: number; complete: boolean }>;
}
