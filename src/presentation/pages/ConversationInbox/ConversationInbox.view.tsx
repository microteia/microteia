import React from 'react';
import { RiChat3Line } from 'react-icons/ri';
import { EntityListView } from '../../components/layout/EntityListView';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { UserAvatar } from '../../components/ui/UserAvatar';
import { ConversationBadgesView } from '../../shared/conversations/ConversationBadges';
import { useT } from '../../shared/i18n/useT';
import { useConversationInboxViewModel } from './ConversationInbox.viewmodel';
import { S } from './ConversationInbox.styles';

const nothing = (): void => undefined;

export const ConversationInboxView: React.FC = () => {
  const t = useT('core.conversations');
  const { loadMoreRef, ...vm } = useConversationInboxViewModel();

  return (
    <EntityListView
      title={t('page.inbox')}
      titleIcon={<RiChat3Line size={22} />}
      canCreate={false}
      onNew={nothing}
      newTitle=""
      filterDefs={vm.filterDefs}
      filterTokens={vm.filterTokens}
      onFilterChange={vm.setFilterTokens}
      filterPlaceholder={t('inbox.filter.search.placeholder')}
      savedFiltersScreenKey="conversation-inbox"
      belowHeader={vm.error && <InfoBanner message={vm.error} />}
      isLoading={vm.loading}
      isEmpty={vm.rows.length === 0}
      emptyIcon={<RiChat3Line />}
      emptyTitle={t('inbox.empty')}
      emptyActionLabel=""
      layout="list"
      compact={vm.onPhone}
      loadMoreRef={loadMoreRef}
      footerNotice={vm.windowNotice}
    >
      <S.List>
        {vm.rows.map((row) => (
          <S.Row key={row.id} type="button" onClick={() => vm.open(row.id)}>
            <S.Avatar><UserAvatar name={row.name} size={44} /></S.Avatar>
            <S.Name $unread={row.unread > 0}>{row.name}</S.Name>
            <S.Badges><ConversationBadgesView status={row.status} tone={row.situation} tags={row.tags} channel={row.channel} /></S.Badges>
            <S.When $unread={row.unread > 0}>{row.when}</S.When>
            <S.Preview $unread={row.unread > 0}>{row.preview}</S.Preview>
            {row.unread > 0 && (
              <S.Unread aria-label={t('inbox.unread', { count: String(row.unread) })}>{row.unread}</S.Unread>
            )}
          </S.Row>
        ))}
      </S.List>
    </EntityListView>
  );
};
