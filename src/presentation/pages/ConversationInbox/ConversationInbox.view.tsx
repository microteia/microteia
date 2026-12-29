import React from 'react';
import { Button } from '../../components/ui/Button';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { Spinner } from '../../components/ui/Spinner';
import { useT } from '../../shared/i18n/useT';
import { ConversationThreadPanelView } from './ConversationThreadPanel';
import { useConversationInboxViewModel } from './ConversationInbox.viewmodel';
import { S } from './ConversationInbox.styles';

export const ConversationInboxView: React.FC = () => {
  const t = useT('core.conversations');
  const vm = useConversationInboxViewModel();

  return (
    <S.Page>
      <S.Sidebar $hiddenOnPhone={vm.selectedId !== null}>
        <S.Filters>
          {vm.filters.map((filter) => (
            <S.Filter key={filter.key} type="button" $active={filter.active} aria-pressed={filter.active} onClick={() => vm.setFilter(filter.key)}>
              {filter.label}
            </S.Filter>
          ))}
        </S.Filters>
        {vm.error && <InfoBanner message={vm.error} />}
        {vm.loading && <Spinner />}
        {!vm.loading && !vm.error && vm.rows.length === 0 && <S.Empty>{t('inbox.empty')}</S.Empty>}
        <S.List>
          {vm.rows.map((row) => (
            <S.Row key={row.id} type="button" $selected={row.selected} aria-current={row.selected} onClick={() => vm.select(row.id)}>
              <S.RowTop>
                <S.Name $unread={row.unread > 0}>{row.name}</S.Name>
                <S.When>{row.when}</S.When>
              </S.RowTop>
              <S.RowTop>
                <S.Preview>{row.preview}</S.Preview>
                {row.unread > 0 && <S.Unread>{row.unread}</S.Unread>}
              </S.RowTop>
              <S.Meta>{row.channel} · {row.status}</S.Meta>
            </S.Row>
          ))}
          {vm.hasMore && <Button size="sm" variant="ghost" onClick={vm.showMore}>{t('inbox.more')}</Button>}
        </S.List>
      </S.Sidebar>
      <S.Main $hiddenOnPhone={vm.selectedId === null}>
        {vm.selectedId
          ? <ConversationThreadPanelView key={vm.selectedId} threadId={vm.selectedId} onBack={vm.back} />
          : <S.Empty>{t('inbox.select')}</S.Empty>}
      </S.Main>
    </S.Page>
  );
};
