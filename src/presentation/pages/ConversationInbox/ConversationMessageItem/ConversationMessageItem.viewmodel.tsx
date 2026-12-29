import { useMemo } from 'react';
import type { ConversationMessage } from '../../../../domain/schema/conversation/conversation';
import { useLocaleFormat, useT } from '../../../shared/i18n/useT';

export type ConversationMessageSide = 'in' | 'out' | 'note';

export interface ConversationMessageItemViewModel {
  side: ConversationMessageSide;
  author: string;
  when: string;
  text: string;
  status: string | null;
  failed: boolean;
}

export const useConversationMessageItemViewModel = (message: ConversationMessage): ConversationMessageItemViewModel => {
  const t = useT('core.conversations');
  const { formatDateTime } = useLocaleFormat();

  return useMemo(() => {
    const failed = message.status === 'failed';
    return {
      side: message.direction,
      author: message.direction === 'note'
        ? t('message.note', { name: message.author.name })
        : message.author.kind === 'system' ? t('message.system') : message.author.name,
      when: formatDateTime(new Date(message.sentAt)),
      text: message.unsupported ? t('message.unsupported', { type: message.unsupported }) : message.text,
      status: !message.status ? null
        : failed && message.error ? t('message.status.failed', { detail: message.error })
          : t(failed ? 'message.status.failed-unknown' : `message.status.${message.status}`),
      failed,
    };
  }, [message, t, formatDateTime]);
};
