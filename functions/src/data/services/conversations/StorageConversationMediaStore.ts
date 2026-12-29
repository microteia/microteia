import type { Bucket } from '@google-cloud/storage';
import type { IConversationMediaStore } from '../../../domain/repositories/IConversationRepository';
import { conversationMediaPath } from '../../../domain/schema/conversation/conversation';
import { conversationMediaType } from '../../../domain/services/conversations/conversationMediaType';

export class StorageConversationMediaStore implements IConversationMediaStore {
  constructor(private readonly bucket: () => Bucket) {}

  async save(tenantId: string, threadId: string, messageId: string, file: { data: Buffer; contentType: string; name: string }) {
    const storagePath = conversationMediaPath(tenantId, threadId, messageId);
    const { contentType, inline } = conversationMediaType(file.data, file.contentType);
    await this.bucket().file(storagePath).save(file.data, {
      resumable: false,
      metadata: {
        contentType,
        contentDisposition: `${inline ? 'inline' : 'attachment'}${file.name ? `; filename*=UTF-8''${encodeURIComponent(file.name)}` : ''}`,
      },
    });
    return { storagePath, contentType };
  }

  async remove(storagePaths: readonly string[]): Promise<void> {
    for (const path of storagePaths) await this.bucket().file(path).delete({ ignoreNotFound: true });
  }
}
