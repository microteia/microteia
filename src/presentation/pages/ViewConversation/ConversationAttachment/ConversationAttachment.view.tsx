import React from 'react';
import { RiFileTextLine } from 'react-icons/ri';
import type { ConversationMedia } from '../../../../domain/schema/conversation/conversation';
import { useConversationAttachmentViewModel } from './ConversationAttachment.viewmodel';
import { S } from './ConversationAttachment.styles';

export const ConversationAttachmentView: React.FC<{ media: ConversationMedia }> = ({ media }) => {
  const vm = useConversationAttachmentViewModel(media);

  return (
    <S.Media>
      {vm.url && vm.player === 'image' && (
        <S.ImageLink href={vm.url} target="_blank" rel="noopener noreferrer" title={vm.name}>
          <S.Image src={vm.url} alt={vm.name} loading="lazy" />
        </S.ImageLink>
      )}
      {vm.url && vm.player === 'audio' && <S.Audio src={vm.url} controls preload="none" aria-label={vm.name} />}
      {vm.url && vm.player === 'video' && <S.Video src={vm.url} controls preload="metadata" aria-label={vm.name} />}
      {vm.url && vm.player === 'link' && (
        <S.Link href={vm.url} target="_blank" rel="noopener noreferrer">
          <RiFileTextLine size={18} /> {vm.name}
        </S.Link>
      )}
      {vm.notice && <S.Notice>{vm.name} — {vm.notice}</S.Notice>}
    </S.Media>
  );
};
