import React from 'react';
import { RiAttachment2 } from 'react-icons/ri';
import type { ConversationMedia } from '../../../../domain/schema/conversation/conversation';
import { useT } from '../../../shared/i18n/useT';
import { useConversationAttachmentViewModel } from './ConversationAttachment.viewmodel';
import { S } from './ConversationAttachment.styles';

export const ConversationAttachmentView: React.FC<{ media: ConversationMedia }> = ({ media }) => {
  const t = useT('core.conversations');
  const vm = useConversationAttachmentViewModel(media);

  return (
    <S.Media>
      {vm.url && vm.player === 'image' && <S.Image src={vm.url} alt={vm.name} loading="lazy" />}
      {vm.url && vm.player === 'audio' && <S.Audio src={vm.url} controls preload="none" aria-label={vm.name} />}
      {vm.url && vm.player === 'video' && <S.Video src={vm.url} controls preload="none" aria-label={vm.name} />}
      {vm.url && (
        <S.Link href={vm.url} target="_blank" rel="noopener noreferrer" title={t('message.media.open')}>
          <RiAttachment2 size={14} /> {vm.name}
        </S.Link>
      )}
      {vm.notice && <S.Notice>{vm.name} — {vm.notice}</S.Notice>}
    </S.Media>
  );
};
