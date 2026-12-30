import React from 'react';
import { RiAddLine, RiDeleteBinLine, RiEditLine, RiPlugLine } from 'react-icons/ri';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { CopyButton } from '../../components/ui/CopyButton';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Spinner } from '../../components/ui/Spinner';
import { useT } from '../../shared/i18n/useT';
import { useConversationChannelsViewModel } from './ConversationChannels.viewmodel';
import { S } from './ConversationChannels.styles';

export const ConversationChannelsView: React.FC = () => {
  const t = useT('core.conversations');
  const vm = useConversationChannelsViewModel();

  return (
    <S.Page>
      <S.Header>
        <div>
          <S.Title>{t('channel.title')}</S.Title>
          <S.Description>{t('channel.description')}</S.Description>
        </div>
        <Button size="sm" onClick={vm.openNew}><RiAddLine size={16} /> {t('channel.add')}</Button>
      </S.Header>

      {vm.loading && <Spinner />}
      {!vm.loading && vm.cards.length === 0 && <S.Empty>{t('channel.empty')}</S.Empty>}
      {vm.cards.map(({ channel, number, status, warning }) => (
        <S.Card key={channel.id}>
          <S.CardHeader>
            <div>
              <S.CardName>{channel.name}</S.CardName>
              <S.Meta>{number} · {status}</S.Meta>
            </div>
            <S.Actions>
              <Button
                size="sm"
                variant="ghost"
                title={t('channel.test')}
                aria-label={t('channel.test')}
                disabled={vm.testingId !== null}
                $isLoading={vm.testingId === channel.id}
                onClick={() => vm.test(channel)}
              >
                <RiPlugLine size={16} />
              </Button>
              <Button size="sm" variant="ghost" title={t('core.ui/action.edit')} aria-label={t('core.ui/action.edit')} onClick={() => vm.openEdit(channel)}>
                <RiEditLine size={16} />
              </Button>
              <Button size="sm" variant="ghost" title={t('core.ui/action.delete')} aria-label={t('core.ui/action.delete')} onClick={() => vm.askRemoval(channel)}>
                <RiDeleteBinLine size={16} />
              </Button>
            </S.Actions>
          </S.CardHeader>
          {warning && <InfoBanner message={warning} />}
          <S.Meta>{t('channel.webhook')}</S.Meta>
          {channel.webhookUrl && (
            <S.CopyRow><S.Label as="span">{t('channel.webhook.url')}</S.Label><S.Code>{channel.webhookUrl}</S.Code><CopyButton text={channel.webhookUrl} size={14} inline /></S.CopyRow>
          )}
          <S.CopyRow><S.Label as="span">{t('channel.webhook.token')}</S.Label><S.Code>{channel.verifyToken}</S.Code><CopyButton text={channel.verifyToken} size={14} inline /></S.CopyRow>
        </S.Card>
      ))}

      {vm.modalOpen && (
        <Modal title={t(vm.editing ? 'channel.edit' : 'channel.new')} onClose={vm.closeModal} size="medium">
          <S.Form>
            <S.Field>
              <S.Label htmlFor="channel-name">{t('channel.field.name')}</S.Label>
              <Input id="channel-name" value={vm.form.name} onChange={(event) => vm.setText('name', event.target.value)} />
            </S.Field>
            <S.Field>
              <S.Label htmlFor="channel-phone-number-id">{t('channel.field.phone-number-id')}</S.Label>
              <Input
                id="channel-phone-number-id"
                inputMode="numeric"
                value={vm.form.phoneNumberId}
                onChange={(event) => vm.setText('phoneNumberId', event.target.value)}
              />
              <S.Meta>{t('channel.field.phone-number-id.hint')}</S.Meta>
            </S.Field>
            <S.Field>
              <S.Label htmlFor="channel-account-id">{t('channel.field.account-id')}</S.Label>
              <Input
                id="channel-account-id"
                inputMode="numeric"
                value={vm.form.accountId}
                onChange={(event) => vm.setText('accountId', event.target.value)}
              />
              <S.Meta>{t('channel.field.account-id.hint')}</S.Meta>
            </S.Field>
            <S.Field>
              <S.Label htmlFor="channel-access-token">{t('channel.field.access-token')}</S.Label>
              <Input
                id="channel-access-token"
                type="password"
                autoComplete="new-password"
                value={vm.form.accessToken}
                placeholder={vm.editing?.hasAccessToken ? t('channel.field.kept') : ''}
                onChange={(event) => vm.setText('accessToken', event.target.value)}
              />
              <S.Meta>{t('channel.field.access-token.hint')}</S.Meta>
            </S.Field>
            <S.Field>
              <S.Label htmlFor="channel-app-secret">{t('channel.field.app-secret')}</S.Label>
              <Input
                id="channel-app-secret"
                type="password"
                autoComplete="new-password"
                value={vm.form.appSecret}
                placeholder={vm.editing?.hasAppSecret ? t('channel.field.kept') : ''}
                onChange={(event) => vm.setText('appSecret', event.target.value)}
              />
              <S.Meta>{t('channel.field.app-secret.hint')}</S.Meta>
            </S.Field>
            <Checkbox checked={vm.form.enabled} onChange={vm.setEnabled} label={t('channel.field.enabled')} />
            {vm.issue && <InfoBanner message={vm.issue} />}
            <S.ModalActions>
              <Button variant="secondary" onClick={vm.closeModal} disabled={vm.saving}>{t('core.ui/action.cancel')}</Button>
              <Button onClick={vm.save} $isLoading={vm.saving} disabled={!vm.canSave}>
                {t(vm.saving ? 'core.ui/action.saving' : 'core.ui/action.save')}
              </Button>
            </S.ModalActions>
          </S.Form>
        </Modal>
      )}

      <ConfirmModal
        isOpen={vm.pendingRemoval !== null}
        title={t('channel.remove.title')}
        message={t('channel.remove.message', { name: vm.pendingRemoval?.name ?? '' })}
        confirmLabel={t('core.ui/action.delete')}
        variant="danger"
        onConfirm={vm.confirmRemoval}
        onCancel={vm.cancelRemoval}
      />
    </S.Page>
  );
};
