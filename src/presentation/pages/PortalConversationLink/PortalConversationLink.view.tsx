import React from 'react';
import { Button } from '../../components/ui/Button';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { Spinner } from '../../components/ui/Spinner';
import { useT } from '../../shared/i18n/useT';
import { TopLayout } from '../Portal/components/TopLayout';
import { S } from './PortalConversationLink.styles';
import { usePortalConversationLinkViewModel } from './PortalConversationLink.viewmodel';

/** No portal: confirma que um número de conversa é da pessoa, e lista os que já são. */
export const PortalConversationLinkView: React.FC = () => {
  const t = useT('core.tenant');
  const vm = usePortalConversationLinkViewModel();

  return (
    <TopLayout>
      <S.Page>
        <S.Title>{t(vm.pending ? 'portal.conversations.confirm.title' : 'portal.conversations')}</S.Title>
        {vm.notice && <InfoBanner variant="info" message={vm.notice} />}
        {vm.error && <InfoBanner message={vm.error} />}
        {vm.loading && <Spinner />}

        {vm.pending && (
          <S.Card>
            <S.Facts>
              {vm.pending.contactName && <><dt>{t('portal.conversations.confirm.name')}</dt><dd>{vm.pending.contactName}</dd></>}
              {vm.pending.contactPhone && <><dt>{t('portal.conversations.confirm.phone')}</dt><dd>{vm.pending.contactPhone}</dd></>}
              {vm.pending.channelName && <><dt>{t('portal.conversations.confirm.channel')}</dt><dd>{vm.pending.channelName}</dd></>}
            </S.Facts>
            <InfoBanner message={t('portal.conversations.confirm.warning')} />
            {vm.signedInAs && <S.Muted>{t('portal.conversations.confirm.account', { email: vm.signedInAs })}</S.Muted>}
            <S.Actions>
              <Button $isLoading={vm.busy} disabled={vm.busy} onClick={vm.confirm}>{t('portal.conversations.confirm.yes')}</Button>
              <Button variant="secondary" disabled={vm.busy} onClick={vm.decline}>{t('portal.conversations.confirm.no')}</Button>
            </S.Actions>
          </S.Card>
        )}

        {!vm.pending && vm.rows && (
          <>
            {!vm.notice && <InfoBanner variant="info" message={t('portal.conversations.open-from-message')} />}
            <S.Muted>{t(vm.rows.length > 0 ? 'portal.conversations.description' : 'portal.conversations.empty')}</S.Muted>
            {vm.rows.map((row) => (
              <S.Row key={row.id}>
                <S.Info>
                  <S.Name>{row.title}</S.Name>
                  <S.Muted>{row.meta}</S.Muted>
                </S.Info>
                <Button variant="secondary" size="sm" disabled={vm.busy} onClick={() => vm.requestRemove(row)}>{t('portal.conversations.remove')}</Button>
              </S.Row>
            ))}
          </>
        )}
      </S.Page>
      <ConfirmModal
        isOpen={!!vm.toRemove}
        title={t('portal.conversations.remove.title')}
        message={t('portal.conversations.remove.message', { phone: vm.toRemove?.title ?? '' })}
        confirmLabel={t('portal.conversations.remove')}
        variant="danger"
        loading={vm.busy}
        onConfirm={vm.confirmRemove}
        onCancel={vm.cancelRemove}
      />
    </TopLayout>
  );
};
