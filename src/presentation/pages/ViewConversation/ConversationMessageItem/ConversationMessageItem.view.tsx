import React from 'react';
import { RiCheckDoubleLine, RiCheckLine, RiErrorWarningLine, RiTimeLine } from 'react-icons/ri';
import type { ConversationDeliveryStatus, ConversationMessage } from '../../../../domain/schema/conversation/conversation';
import { ConversationAttachmentView } from '../ConversationAttachment';
import { useConversationMessageItemViewModel } from './ConversationMessageItem.viewmodel';
import { S } from './ConversationMessageItem.styles';

interface ConversationMessageItemProps {
  message: ConversationMessage;
  quoted: string | null;
  day: string | null;
  grouped: boolean;
}

const ICONS: Record<ConversationDeliveryStatus, React.ReactNode> = {
  pending: <RiTimeLine size={13} />,
  sent: <RiCheckLine size={14} />,
  delivered: <RiCheckDoubleLine size={14} />,
  read: <RiCheckDoubleLine size={14} />,
  failed: <RiErrorWarningLine size={14} />,
};

export const ConversationMessageItemView: React.FC<ConversationMessageItemProps> = ({ message, quoted, day, grouped }) => {
  const vm = useConversationMessageItemViewModel(message, grouped);

  return (
    <>
      {day && <S.Day>{day}</S.Day>}
      <S.Bubble $side={vm.side} $grouped={grouped && !day}>
        {vm.author && <S.Author>{vm.author}</S.Author>}
        {quoted && <S.Quote>{quoted}</S.Quote>}
        {message.media && <ConversationAttachmentView media={message.media} />}
        {vm.text && <S.Text>{vm.text}</S.Text>}
        <S.Meta title={vm.fullWhen}>
          {vm.when}
          {message.status && <S.Delivery $status={message.status} role="img" aria-label={vm.status} title={vm.status}>{ICONS[message.status]}</S.Delivery>}
        </S.Meta>
        {vm.failure && <S.Failure>{vm.failure}</S.Failure>}
      </S.Bubble>
    </>
  );
};
