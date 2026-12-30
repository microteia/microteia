import { useMemo } from 'react';
import type { ConversationMessage } from '../../../../domain/schema/conversation/conversation';
import { useLocaleFormat, useT } from '../../../shared/i18n/useT';

export type ConversationMessageSide = 'in' | 'out' | 'note';

export interface ConversationMessageItemViewModel {
  side: ConversationMessageSide;
  /** Quem da equipe escreveu. O contato é um só, e o cabeçalho já o nomeia. */
  author: string | null;
  when: string;
  fullWhen: string;
  text: string;
  status: string;
  /** Por que não foi entregue: à vista, e não só na dica do ícone. */
  failure: string | null;
}

export const useConversationMessageItemViewModel = (message: ConversationMessage, grouped: boolean): ConversationMessageItemViewModel => {
  const t = useT('core.conversations');
  const { formatDateTime, formatTime } = useLocaleFormat();

  return useMemo(() => {
    const failed = message.status === 'failed';
    const sentAt = new Date(message.sentAt);
    const status = !message.status ? ''
      : failed && message.error ? t('message.status.failed', { detail: message.error })
        : t(failed ? 'message.status.failed-unknown' : `message.status.${message.status}`);
    const author = message.direction === 'note'
      ? t('message.note', { name: message.author.name })
      : message.author.kind === 'system' ? t('message.system') : message.author.name;
    return {
      side: message.direction,
      author: grouped || message.direction === 'in' ? null : author,
      when: formatTime(sentAt),
      fullWhen: formatDateTime(sentAt),
      text: message.unsupported ? t('message.unsupported', { type: message.unsupported }) : message.text,
      status,
      failure: failed ? status : null,
    };
  }, [message, grouped, t, formatDateTime, formatTime]);
};
