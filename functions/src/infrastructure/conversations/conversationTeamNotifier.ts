import type { DispatchNotificationUseCase } from '../../domain/usecases/DispatchNotificationUseCase';
import type { ConversationThread } from '../../domain/schema/conversation/conversation';
import { CONVERSATION_INBOX_PAGE_KEY, PERMISSION_CONVERSATIONS_READ, PERMISSION_CONVERSATIONS_REPLY } from '../../domain/schema/conversation/conversation';

export const CONVERSATION_MESSAGE_CATEGORY = 'core.automation/conversation-message';

/**
 * Avisa quem está com a conversa; na fila, quem pode responder. O texto da mensagem NÃO vai: o aviso sai por
 * e-mail e pelo push, para telas que mostram o conteúdo a quem estiver ao lado.
 */
export const conversationTeamNotifier = (dispatch: DispatchNotificationUseCase) =>
  async (tenantId: string, thread: ConversationThread, ref: string): Promise<void> => {
    await dispatch.execute({
      tenantId,
      source: 'core.conversations',
      title: '@core.conversations/notice.title',
      message: thread.assigneeId ? '@core.conversations/notice.assigned' : '@core.conversations/notice.queued',
      params: { contact: thread.contactName, channel: thread.channelName },
      link: CONVERSATION_INBOX_PAGE_KEY,
      category: CONVERSATION_MESSAGE_CATEGORY,
      dedupKey: `conversation-${ref}`,
      channels: { audit: false, inApp: true, email: true, push: true },
      recipientIds: thread.assigneeId ? [thread.assigneeId] : [],
      recipientPermissions: thread.assigneeId ? [] : [PERMISSION_CONVERSATIONS_READ, PERMISSION_CONVERSATIONS_REPLY],
    });
  };
