import type { ConversationTexts } from '../../domain/usecases/ProcessConversationEventUseCase';
import type { INotificationTextCatalog } from '../../domain/repositories/INotificationDelivery';

/** Quem lê é o contato, que não tem idioma aqui: vale o do escritório. */
export const conversationTexts = (
  catalog: INotificationTextCatalog,
  officeLocale: (tenantId: string) => Promise<string>,
) => async (tenantId: string): Promise<ConversationTexts> => {
  const resolve = await catalog.resolverFor(tenantId, await officeLocale(tenantId));
  return {
    question: resolve('@core.conversations/auto.question', {}),
    continueLabel: resolve('@core.conversations/auto.continue', {}),
    newLabel: resolve('@core.conversations/auto.new', {}),
  };
};
