import React from 'react';
import type { ConversationMessage } from '../../../../domain/schema/conversation/conversation';
import { ConversationAttachmentView } from '../ConversationAttachment';
import { useConversationMessageItemViewModel } from './ConversationMessageItem.viewmodel';
import { S } from './ConversationMessageItem.styles';

interface ConversationMessageItemProps {
  message: ConversationMessage;
  quoted: string | null;
}

export const ConversationMessageItemView: React.FC<ConversationMessageItemProps> = ({ message, quoted }) => {
  const vm = useConversationMessageItemViewModel(message);

  return (
    <S.Bubble $side={vm.side}>
      <S.Author>{vm.author}</S.Author>
      {quoted && <S.Quote>{quoted}</S.Quote>}
      {message.media && <ConversationAttachmentView media={message.media} />}
      {vm.text && <S.Text>{vm.text}</S.Text>}
      <S.Meta $failed={vm.failed}>{vm.when}{vm.status && ` · ${vm.status}`}</S.Meta>
    </S.Bubble>
  );
};
