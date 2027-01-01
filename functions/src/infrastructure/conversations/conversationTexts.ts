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
    code: {
      confirmed: resolve('@core.conversations/auto.identity.confirmed', {}),
      wrong: resolve('@core.conversations/auto.identity.wrong', {}),
      expired: resolve('@core.conversations/auto.identity.expired', {}),
    },
  };
};
