import type { PluginRecord } from '../../kernel';
import { lazyView, page } from '../contributionBuilders';
import { messageBundleContribution } from '../../domain/schema/i18n/extensionPoints';
import {
  CONVERSATION_CHANNELS_PAGE_KEY,
  CONVERSATION_INBOX_PAGE_KEY,
  CONVERSATION_TAB_PREFIX,
  PERMISSION_CONVERSATIONS_READ,
} from '../../domain/schema/conversation/conversation';
import { coreMessage, CORE_CONVERSATIONS_MESSAGES } from '../coreMessages';

/**
 * As conversas com quem é de fora do escritório (#178). As páginas são do NÚCLEO porque as coleções são
 * reservadas; o MENU é da extensão que liga o recurso — sem ela instalada, nada daqui aparece.
 */
export const coreConversationsPlugin: PluginRecord = {
  trusted: true,
  implementations: {
    ConversationInboxView: lazyView(
      () => import('../../presentation/pages/ConversationInbox/ConversationInbox.view'),
      'ConversationInboxView',
    ),
    ViewConversationView: lazyView(
      () => import('../../presentation/pages/ViewConversation/ViewConversation.view'),
      'ViewConversationView',
    ),
    ConversationChannelsView: lazyView(
      () => import('../../presentation/pages/ConversationChannels/ConversationChannels.view'),
      'ConversationChannelsView',
    ),
  },
  manifest: {
    id: 'core.conversations',
    version: '1.0.0',
    kernel: '^2.0.0',
    // eslint-disable-next-line no-restricted-syntax -- metadado do plugin do NÚCLEO: não é renderizado.
    name: 'Conversations',
    dependencies: { 'core.ui': '^1.0.0' },
    contributes: [
      messageBundleContribution(coreMessage('core.conversations', CORE_CONVERSATIONS_MESSAGES)),
      page({ key: CONVERSATION_INBOX_PAGE_KEY, title: '@core.conversations/page.inbox', icon: 'chat3', mobile: true }, 'ConversationInboxView'),
      page(
        {
          key: '',
          keyPrefix: CONVERSATION_TAB_PREFIX,
          title: '@core.conversations/page.conversation',
          icon: 'chat3',
          mobile: true,
          requiredPermissions: [PERMISSION_CONVERSATIONS_READ],
        },
        'ViewConversationView',
      ),
      page({ key: CONVERSATION_CHANNELS_PAGE_KEY, title: '@core.conversations/page.channels', icon: 'smartphone' }, 'ConversationChannelsView'),
    ],
  },
};
