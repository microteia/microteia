import React from 'react';
import { RiArrowLeftLine, RiDeleteBinLine, RiSendPlaneLine } from 'react-icons/ri';
import { Button } from '../../../components/ui/Button';
import { ConfirmModal } from '../../../components/ui/ConfirmModal';
import { InfoBanner } from '../../../components/ui/InfoBanner';
import { Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { SearchSelect } from '../../../components/ui/SearchSelect';
import { Spinner } from '../../../components/ui/Spinner';
import { useT } from '../../../shared/i18n/useT';
import { ConversationMessageItemView } from '../ConversationMessageItem';
import { useConversationThreadPanelViewModel } from './ConversationThreadPanel.viewmodel';
import { S } from './ConversationThreadPanel.styles';

interface ConversationThreadPanelProps {
  threadId: string;
  onBack: () => void;
}

export const ConversationThreadPanelView: React.FC<ConversationThreadPanelProps> = ({ threadId, onBack }) => {
  const t = useT('core.conversations');
  const vm = useConversationThreadPanelViewModel(threadId, onBack);

  return (
    <S.Panel>
      <S.Header>
        <S.Back type="button" onClick={onBack} aria-label={t('thread.back')} title={t('thread.back')}>
          <RiArrowLeftLine size={18} />
        </S.Back>
        <S.Heading>
          <S.Title>{vm.title}</S.Title>
          <S.Subtitle>{vm.subtitle}</S.Subtitle>
        </S.Heading>
        <S.Actions>
          {vm.moves.map((move) => (
            <Button key={move.key} size="sm" variant={move.primary ? 'primary' : 'secondary'} disabled={vm.busy} onClick={() => vm.move(move.key)}>
              {move.label}
            </Button>
          ))}
          {vm.canTransfer && (
            <Button size="sm" variant="secondary" disabled={vm.busy} onClick={vm.openTransfer}>{t('thread.transfer')}</Button>
          )}
          {vm.canErase && vm.state === 'ready' && (
            <Button size="sm" variant="ghost" disabled={vm.busy} onClick={vm.askErase} title={t('thread.erase')} aria-label={t('thread.erase')}>
              <RiDeleteBinLine size={16} />
            </Button>
          )}
        </S.Actions>
      </S.Header>

      {vm.error && <InfoBanner message={vm.error} />}
      {vm.state === 'loading' && !vm.error && <Spinner />}
      {vm.state === 'gone' && <S.Empty>{t('thread.gone')}</S.Empty>}
      {vm.continuing && <InfoBanner variant="info" message={t('thread.continuation')} />}

      <S.Messages>
        {vm.messages.map((row) => <ConversationMessageItemView key={row.message.id} message={row.message} quoted={row.quoted} />)}
        {vm.hasOlder && <Button size="sm" variant="ghost" onClick={vm.showOlder}>{t('thread.older')}</Button>}
      </S.Messages>

      {vm.canCompose && (
        <S.Composer $note={vm.mode === 'note'}>
          <S.Modes>
            <S.Mode type="button" $active={vm.mode === 'reply'} aria-pressed={vm.mode === 'reply'} onClick={() => vm.setMode('reply')}>
              {t('compose.reply')}
            </S.Mode>
            <S.Mode type="button" $active={vm.mode === 'note'} aria-pressed={vm.mode === 'note'} onClick={() => vm.setMode('note')}>
              {t('compose.note')}
            </S.Mode>
          </S.Modes>
          {vm.replyHint?.blocked && <InfoBanner variant="info" message={vm.replyHint.message} />}
          {!vm.replyHint?.blocked && (
            <Textarea
              rows={3}
              value={vm.draft}
              maxLength={vm.maxLength}
              aria-label={t(vm.mode === 'note' ? 'compose.note' : 'compose.reply')}
              placeholder={t(vm.mode === 'note' ? 'compose.note.placeholder' : 'compose.reply.placeholder')}
              onChange={(event) => vm.setDraft(event.target.value)}
            />
          )}
          {!vm.replyHint?.blocked && (
            <S.SendRow>
              <S.Hint>{vm.replyHint?.message}</S.Hint>
              <Button size="sm" disabled={!vm.canSend} $isLoading={vm.busy} onClick={vm.send}>
                <RiSendPlaneLine size={16} /> {t(vm.mode === 'note' ? 'compose.save-note' : 'compose.send')}
              </Button>
            </S.SendRow>
          )}
        </S.Composer>
      )}

      {vm.transferOptions && (
        <Modal title={t('thread.transfer')} onClose={vm.closeTransfer} size="small">
          <SearchSelect label={t('thread.transfer.to')} options={vm.transferOptions} value="" onChange={vm.transferTo} disabled={vm.busy} />
        </Modal>
      )}
      <ConfirmModal
        isOpen={vm.erasing}
        title={t('thread.erase.title')}
        message={t('thread.erase.message', { name: vm.title })}
        confirmLabel={t('thread.erase')}
        variant="danger"
        loading={vm.busy}
        onConfirm={vm.confirmErase}
        onCancel={vm.cancelErase}
      />
    </S.Panel>
  );
};
