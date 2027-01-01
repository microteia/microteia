import React from 'react';
import { RiShieldCheckLine, RiShieldUserLine } from 'react-icons/ri';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { useT } from '../../../shared/i18n/useT';
import { S } from './ConversationIdentity.styles';
import { useConversationIdentityViewModel, type ConversationIdentityProps } from './ConversationIdentity.viewmodel';

/** Se quem escreve já provou quem é, e o pedido para provar. */
export const ConversationIdentityView: React.FC<ConversationIdentityProps> = (props) => {
  const t = useT('core.conversations');
  const vm = useConversationIdentityViewModel(props);

  if (!vm.badge) return null;
  return (
    <>
      <S.Badge $verified={vm.badge.verified} title={vm.badge.hint}>
        {vm.badge.verified ? <RiShieldCheckLine size={12} /> : <RiShieldUserLine size={12} />}
        {vm.badge.label}
      </S.Badge>
      {vm.offersAsk && <S.Ask type="button" onClick={vm.openAsk}>{t('identity.ask')}</S.Ask>}
      {vm.asking && (
        <Modal title={t('identity.ask')} onClose={vm.closeAsk} size="small">
          <S.Options>
            <S.Text>{t('identity.ask.description')}</S.Text>
            {vm.options.map((option) => (
              <S.Option key={option.method}>
                <S.Text>{option.hint}</S.Text>
                <Button variant="secondary" disabled={vm.busy} onClick={() => vm.ask(option.method)}>{option.label}</Button>
              </S.Option>
            ))}
          </S.Options>
        </Modal>
      )}
    </>
  );
};
