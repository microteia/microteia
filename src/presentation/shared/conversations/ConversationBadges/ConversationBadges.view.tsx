import React from 'react';
import type { BaseTag } from '../../../components/ui/TagManager/TagManager.viewmodel';
import type { ConversationTone } from './ConversationBadges.styles';
import { S } from './ConversationBadges.styles';

interface ConversationBadgesProps {
  status: string;
  tone: ConversationTone;
  tags: readonly BaseTag[];
  /** O canal, quando dizê-lo distingue uma conversa da outra. */
  channel?: string | null;
}

export const ConversationBadgesView: React.FC<ConversationBadgesProps> = ({ status, tone, tags, channel }) => (
  <S.Badges>
    <S.Status $tone={tone}>{status}</S.Status>
    {tags.map((tag) => <S.Tag key={tag.id} $color={tag.color}><S.Dot $color={tag.color} />{tag.name}</S.Tag>)}
    {channel && <S.Channel>{channel}</S.Channel>}
  </S.Badges>
);
