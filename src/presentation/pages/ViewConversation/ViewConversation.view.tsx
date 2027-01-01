import React from 'react';
import { RiDeleteBinLine, RiSendPlaneFill, RiStickyNoteLine } from 'react-icons/ri';
import { Button } from '../../components/ui/Button';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { Modal } from '../../components/ui/Modal';
import { SearchSelect } from '../../components/ui/SearchSelect';
import { Spinner } from '../../components/ui/Spinner';
import { TagIconButton } from '../../components/ui/TagIconButton';
import { TagManager } from '../../components/ui/TagManager';
import { UserAvatar } from '../../components/ui/UserAvatar';
import { ConversationBadgesView } from '../../shared/conversations/ConversationBadges';
import { useT } from '../../shared/i18n/useT';
import { ConversationIdentityView } from './ConversationIdentity';
import { ConversationMessageItemView } from './ConversationMessageItem';
import { useViewConversationViewModel } from './ViewConversation.viewmodel';
import { S } from './ViewConversation.styles';

export const ViewConversationView: React.FC<{ tabKey: string }> = ({ tabKey }) => {
  const t = useT('core.conversations');
  const vm = useViewConversationViewModel(tabKey);

  if (vm.state !== 'ready') {
    return (
      <S.Page>
        {vm.error && <InfoBanner message={vm.error} />}
        {vm.state === 'loading' && !vm.error && <S.Centered><Spinner /></S.Centered>}
        {vm.state === 'gone' && <S.Centered>{t('thread.gone')}</S.Centered>}
      </S.Page>
    );
  }

  return (
    <S.Page>
      <S.Header>
        <UserAvatar name={vm.title} size={44} />
        <S.Heading>
          <S.Title>{vm.title}</S.Title>
          <S.Subtitle>{vm.subtitle}</S.Subtitle>
          <S.Badges>
            <ConversationBadgesView status={vm.status} tone={vm.situation} tags={vm.tags} />
            {vm.identity && <ConversationIdentityView {...vm.identity} />}
            {vm.canTag && <TagIconButton onClick={vm.openTags} />}
          </S.Badges>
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
          {vm.canErase && (
            <Button size="sm" variant="ghost" disabled={vm.busy} onClick={vm.askErase} title={t('thread.erase')} aria-label={t('thread.erase')}>
              <RiDeleteBinLine size={16} />
            </Button>
          )}
        </S.Actions>
      </S.Header>

      {vm.error && <InfoBanner message={vm.error} />}

      <S.Messages>
        <S.Column>
          {vm.hasOlder && <S.Older><Button size="sm" variant="ghost" onClick={vm.showOlder}>{t('thread.older')}</Button></S.Older>}
          {vm.messages.length === 0 && <S.Centered>{t('thread.empty')}</S.Centered>}
          {vm.messages.map((row) => <ConversationMessageItemView key={row.message.id} {...row} />).reverse()}
          {vm.continuing && <InfoBanner variant="info" message={t('thread.continuation')} />}
        </S.Column>
      </S.Messages>

      {vm.canCompose && (
        <S.Footer>
          <S.Composer $note={vm.mode === 'note'}>
            <S.Modes>
              <S.Mode type="button" $active={vm.mode === 'reply'} aria-pressed={vm.mode === 'reply'} onClick={() => vm.setMode('reply')}>
                <RiSendPlaneFill size={14} /> {t('compose.reply')}
              </S.Mode>
              <S.Mode type="button" $active={vm.mode === 'note'} aria-pressed={vm.mode === 'note'} onClick={() => vm.setMode('note')}>
                <RiStickyNoteLine size={14} /> {t('compose.note')}
              </S.Mode>
            </S.Modes>
            {vm.replyHint?.blocked ? <S.Blocked>{vm.replyHint.message}</S.Blocked> : (
              <>
                <S.Draft
                  rows={2}
                  value={vm.draft}
                  maxLength={vm.maxLength}
                  aria-label={t(vm.mode === 'note' ? 'compose.note' : 'compose.reply')}
                  placeholder={t(vm.mode === 'note' ? 'compose.note.placeholder' : 'compose.reply.placeholder')}
                  onChange={(event) => vm.setDraft(event.target.value)}
                  onKeyDown={vm.onDraftKeyDown}
                />
                <S.SendRow>
                  <S.Hint>{[vm.replyHint?.message, vm.sendsOnEnter && t('compose.keys')].filter(Boolean).join(' ')}</S.Hint>
                  <Button size="sm" disabled={!vm.canSend} $isLoading={vm.busy} onClick={vm.send}>
                    <RiSendPlaneFill size={16} /> {t(vm.mode === 'note' ? 'compose.save-note' : 'compose.send')}
                  </Button>
                </S.SendRow>
              </>
            )}
          </S.Composer>
        </S.Footer>
      )}

      {vm.tagging && <TagManager entityId={vm.threadId} adapter={vm.tagAdapter} onClose={vm.closeTags} />}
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
    </S.Page>
  );
};
