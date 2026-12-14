import React from 'react';
import type { MailboxView } from '../../../../domain/schema/mailbox';
import { Modal } from '../../../components/ui/Modal';
import { MailboxDiagnosis } from '../MailboxDiagnosis';
import { MailboxReceived } from '../MailboxReceived';
import { useMailboxActivityViewModel } from './MailboxActivity.viewmodel';
import { S } from './MailboxActivity.styles';

interface MailboxActivityProps {
  mailbox: MailboxView;
  onClose: () => void;
}

export const MailboxActivity: React.FC<MailboxActivityProps> = ({ mailbox, onClose }) => {
  const vm = useMailboxActivityViewModel(mailbox);

  return (
    <Modal title={vm.title} onClose={onClose} size="xlarge">
      <S.Body>
        {vm.tabs.length > 1 && (
          <S.Tabs role="tablist">
            {vm.tabs.map((tab) => (
              <S.Tab
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={vm.active === tab.key}
                $active={vm.active === tab.key}
                onClick={() => vm.setActive(tab.key)}
              >
                {tab.label}
              </S.Tab>
            ))}
          </S.Tabs>
        )}
        {vm.active === 'received' ? <MailboxReceived mailbox={mailbox} /> : <MailboxDiagnosis mailbox={mailbox} />}
      </S.Body>
    </Modal>
  );
};
