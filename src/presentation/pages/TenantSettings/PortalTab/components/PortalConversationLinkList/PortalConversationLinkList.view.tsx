import React from 'react';
import { RiLinkUnlink } from 'react-icons/ri';
import { Button } from '../../../../../components/ui/Button';
import { ConfirmModal } from '../../../../../components/ui/ConfirmModal';
import { useT } from '../../../../../shared/i18n/useT';
import { PortalAccessRow } from '../PortalAccessRow';
import { PortalListFrame } from '../PortalListFrame';
import { usePortalConversationLinkListViewModel } from './PortalConversationLinkList.viewmodel';

/** Configurações › Portal: que contato de conversa foi confirmado como que convidado. */
export const PortalConversationLinkList: React.FC = () => {
  const t = useT('core.tenant');
  const vm = usePortalConversationLinkListViewModel();

  if (!vm.visible) return null;
  return (
    <>
      <PortalListFrame title={t('portal.conversation-links')} list={vm.list} emptyMessage={t('portal.conversation-links.empty')}>
        {vm.rows.map((row) => (
          <PortalAccessRow
            key={row.id}
            name={row.name}
            verified={row.method}
            meta={row.meta}
            subjects={[]}
            actions={(
              <Button
                variant="ghost"
                size="sm"
                onClick={() => vm.requestRemove(row)}
                title={t('portal.conversations.remove')}
                aria-label={t('portal.conversations.remove')}
              >
                <RiLinkUnlink size={14} />
              </Button>
            )}
          />
        ))}
      </PortalListFrame>
      <ConfirmModal
        isOpen={!!vm.toRemove}
        onConfirm={() => void vm.confirmRemove()}
        onCancel={vm.cancelRemove}
        title={t('portal.conversations.remove.title')}
        message={t('portal.conversations.remove.message', { phone: vm.toRemove?.name ?? '' })}
        confirmLabel={t('portal.conversations.remove')}
        variant="danger"
      />
    </>
  );
};
