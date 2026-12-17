import type { Bucket } from '@google-cloud/storage';
import type { AssistantUpload, IAssistantUploadStore } from '../../domain/repositories/IAssistantUploadStore';
import {
  ASSISTANT_UPLOADS_FOLDER,
  assistantUploadPath,
  assistantUploadsPrefix,
  isAssistantUploadId,
} from '../../domain/schema/assistant/assistantFile';
import { agentDocumentContentType, agentDocumentName } from '../../domain/schema/agent/agentDocument';

const PURGE_PAGE = 500;

export class FirebaseAssistantUploadStore implements IAssistantUploadStore {
  constructor(private readonly bucket: () => Bucket) {}

  async find(tenantId: string, userId: string, uploadId: string): Promise<AssistantUpload | null> {
    const file = this.fileOf(tenantId, userId, uploadId);
    if (!file) return null;
    const [exists] = await file.exists();
    if (!exists) return null;
    const [metadata] = await file.getMetadata();
    const name = agentDocumentName(String(metadata.metadata?.name ?? '')) ?? uploadId;
    return {
      uploadId,
      name,
      contentType: agentDocumentContentType(name, metadata.contentType),
      size: Number(metadata.size ?? 0),
    };
  }

  async read(tenantId: string, userId: string, uploadId: string): Promise<Buffer | null> {
    const file = this.fileOf(tenantId, userId, uploadId);
    if (!file) return null;
    const [exists] = await file.exists();
    if (!exists) return null;
    const [content] = await file.download();
    return content;
  }

  async remove(tenantId: string, userId: string, uploadIds: readonly string[]): Promise<void> {
    await Promise.all(uploadIds.map((uploadId) =>
      this.fileOf(tenantId, userId, uploadId)?.delete({ ignoreNotFound: true })));
  }

  async removeAllOf(tenantId: string, userId: string): Promise<void> {
    await this.bucket().deleteFiles({ prefix: assistantUploadsPrefix(tenantId, userId) });
  }

  async purgeSentBefore(before: Date, hasTime: () => boolean): Promise<{ deleted: number; complete: boolean }> {
    let deleted = 0;
    let pageToken: string | undefined;
    do {
      if (!hasTime()) return { deleted, complete: false };
      const [files, next] = await this.bucket().getFiles({
        prefix: `${ASSISTANT_UPLOADS_FOLDER}/`,
        maxResults: PURGE_PAGE,
        autoPaginate: false,
        ...(pageToken ? { pageToken } : {}),
      });
      const expired = files.filter((file) => {
        const created = Date.parse(String(file.metadata.timeCreated ?? ''));
        return Number.isFinite(created) && created < before.getTime();
      });
      await Promise.all(expired.map((file) => file.delete({ ignoreNotFound: true })));
      deleted += expired.length;
      pageToken = (next as { pageToken?: string } | null)?.pageToken;
    } while (pageToken);
    return { deleted, complete: true };
  }

  private fileOf(tenantId: string, userId: string, uploadId: string) {
    return isAssistantUploadId(uploadId) ? this.bucket().file(assistantUploadPath(tenantId, userId, uploadId)) : null;
  }
}
