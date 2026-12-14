import React from 'react';
import type { MailboxView } from '../../../../domain/schema/mailbox';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import { useT } from '../../../shared/i18n/useT';
import { useMailboxReceivedViewModel } from './MailboxReceived.viewmodel';
import { S } from './MailboxReceived.styles';

interface MailboxReceivedProps {
  mailbox: MailboxView;
}

export const MailboxReceived: React.FC<MailboxReceivedProps> = ({ mailbox }) => {
  const t = useT('core.automation');
  const vm = useMailboxReceivedViewModel(mailbox);

  return (
    <S.Body>
      <S.Description>{vm.description}</S.Description>
      {vm.loading && <Spinner />}
      {vm.emptyText && <S.Empty>{vm.emptyText}</S.Empty>}

      {vm.rows.length > 0 && (
        <div>
          <S.Header>
            <div>{t('mailbox.received.column.received')}</div>
            <div>{t('mailbox.diagnosis.column.message')}</div>
            <div>{t('mailbox.received.column.automations')}</div>
          </S.Header>
          <S.Rows>
            {vm.rows.map((row) => (
              <S.Row key={row.key}>
                <S.Date>{row.receivedAt}</S.Date>
                <S.Message>
                  <S.Sender title={row.sender}>{row.sender}</S.Sender>
                  <S.Subject title={row.subject}>{row.subject}</S.Subject>
                </S.Message>
                <S.Deliveries>
                  {row.deliveries.map((delivery) => (
                    <S.Delivery key={delivery.key} $tone={delivery.tone}>
                      <S.DeliveryWorkflow>{delivery.workflow}</S.DeliveryWorkflow>
                      {delivery.status}
                      {delivery.runsOf && (
                        <S.RunsLink type="button" onClick={() => vm.openRuns(delivery.runsOf as string)}>
                          {t('mailbox.diagnosis.open-run')}
                        </S.RunsLink>
                      )}
                    </S.Delivery>
                  ))}
                </S.Deliveries>
              </S.Row>
            ))}
          </S.Rows>
        </div>
      )}

      {vm.hasMore && (
        <S.More>
          <Button variant="secondary" size="sm" onClick={() => void vm.loadMore()} $isLoading={vm.loadingMore} disabled={vm.loadingMore}>
            {t('mailbox.received.more')}
          </Button>
        </S.More>
      )}
    </S.Body>
  );
};
