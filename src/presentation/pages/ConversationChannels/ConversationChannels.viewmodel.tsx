import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../infrastructure/di/useDI';
import { useNotification } from '../../../stores/useNotification';
import { useTenant } from '../../../stores/useTenant';
import { errorParamsOf } from '../../../domain/errors/LocalizedError';
import type { ConversationChannelLink, ConversationChannelSettings, ConversationChannelView } from '../../../domain/schema/conversation/conversation';
import { EMPTY_CONVERSATION_CHANNEL, conversationChannelIssue, conversationCredentialWarning } from '../../../domain/schema/conversation/conversation';
import { makeManageConversationChannelsUseCase } from '../../../domain/usecases/conversations/ConversationUseCases';
import { useLabel, useLocaleFormat, useT } from '../../shared/i18n/useT';

export interface ConversationChannelForm extends ConversationChannelSettings {
  accessToken: string;
  appSecret: string;
}

export type ConversationChannelTextField = 'name' | 'phoneNumberId' | 'accountId' | 'accessToken' | 'appSecret';

export interface ConversationChannelCard {
  channel: ConversationChannelView;
  number: string;
  status: string;
  warning: string | null;
}

export interface ConversationChannelsViewModel {
  loading: boolean;
  cards: ConversationChannelCard[];
  modalOpen: boolean;
  editing: ConversationChannelView | null;
  form: ConversationChannelForm;
  issue: string | null;
  canSave: boolean;
  saving: boolean;
  testingId: string | null;
  pendingRemoval: ConversationChannelView | null;
  openNew: () => void;
  openEdit: (channel: ConversationChannelView) => void;
  closeModal: () => void;
  setText: (field: ConversationChannelTextField, value: string) => void;
  setEnabled: (value: boolean) => void;
  save: () => void;
  test: (channel: ConversationChannelView) => void;
  askRemoval: (channel: ConversationChannelView) => void;
  cancelRemoval: () => void;
  confirmRemoval: () => void;
}

const TESTED: Record<ConversationChannelLink, { key: string; variant: 'success' | 'warning' }> = {
  linked: { key: 'channel.test.ok', variant: 'success' },
  created: { key: 'channel.test.link-created', variant: 'success' },
  unchecked: { key: 'channel.test.link-unchecked', variant: 'warning' },
  'account-needed': { key: 'channel.test.account-needed', variant: 'warning' },
};

const EMPTY_FORM: ConversationChannelForm = { ...EMPTY_CONVERSATION_CHANNEL, accessToken: '', appSecret: '' };

export const useConversationChannelsViewModel = (): ConversationChannelsViewModel => {
  const { conversationService } = useDI();
  const { currentTenant } = useTenant();
  const { notify } = useNotification();
  const t = useT('core.conversations');
  const label = useLabel();
  const { formatDateTime } = useLocaleFormat();
  const uc = useMemo(() => makeManageConversationChannelsUseCase(conversationService), [conversationService]);
  const tenantId = currentTenant?.id ?? '';

  const [channels, setChannels] = useState<ConversationChannelView[]>([]);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listVersion, setListVersion] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ConversationChannelView | null>(null);
  const [form, setForm] = useState<ConversationChannelForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<ConversationChannelView | null>(null);

  const reload = useCallback(() => setListVersion((version) => version + 1), []);
  const fail = useCallback((error: unknown) => {
    notify(label(error instanceof Error ? error.message : String(error), errorParamsOf(error)), 'error');
  }, [notify, label]);

  useEffect(() => {
    if (!tenantId) return undefined;
    let cancelled = false;
    uc.list(tenantId)
      .then((loaded) => {
        if (cancelled) return;
        setChannels(loaded);
        setLoadedAt(Date.now());
      })
      .catch((error) => { if (!cancelled) fail(error); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [uc, tenantId, listVersion, fail]);

  const warningOf = useCallback((channel: ConversationChannelView): string | null => {
    const warning = channel.enabled ? conversationCredentialWarning(channel, loadedAt) : null;
    return warning && t(`channel.credential.${warning.kind}`, { when: formatDateTime(new Date(warning.at)) });
  }, [loadedAt, t, formatDateTime]);

  const cards = useMemo<ConversationChannelCard[]>(() => channels.map((channel) => ({
    channel,
    warning: warningOf(channel),
    number: channel.displayPhone ?? channel.phoneNumberId,
    status: !channel.enabled
      ? t('channel.status.off')
      : channel.lastReceivedAt === null
        ? t('channel.status.waiting')
        : t('channel.status.received', { when: formatDateTime(new Date(channel.lastReceivedAt)) }),
  })), [channels, warningOf, t, formatDateTime]);

  const settings = useMemo<ConversationChannelSettings>(() => ({
    name: form.name.trim(), transport: form.transport, phoneNumberId: form.phoneNumberId.trim(), accountId: form.accountId.trim(),
    enabled: form.enabled,
  }), [form]);
  const found = conversationChannelIssue(settings)
    ?? (!editing && (!form.accessToken.trim() || !form.appSecret.trim()) ? '@core.conversations/channel.issue.credentials' : null);

  const openNew = useCallback(() => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }, []);
  const openEdit = useCallback((channel: ConversationChannelView) => {
    setEditing(channel);
    setForm({
      name: channel.name, transport: channel.transport, phoneNumberId: channel.phoneNumberId, accountId: channel.accountId,
      enabled: channel.enabled, accessToken: '', appSecret: '',
    });
    setModalOpen(true);
  }, []);
  const closeModal = useCallback(() => setModalOpen(false), []);
  const setText = useCallback((field: ConversationChannelTextField, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  }, []);
  const setEnabled = useCallback((enabled: boolean) => setForm((current) => ({ ...current, enabled })), []);

  const save = useCallback(async () => {
    if (!tenantId || found) return;
    setSaving(true);
    try {
      await uc.save(tenantId, {
        id: editing?.id ?? null, settings, accessToken: form.accessToken.trim(), appSecret: form.appSecret.trim(),
      });
      notify(t('channel.saved'), 'success');
      setModalOpen(false);
      reload();
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  }, [tenantId, found, uc, editing, settings, form.accessToken, form.appSecret, notify, t, reload, fail]);

  const test = useCallback(async (channel: ConversationChannelView) => {
    setTestingId(channel.id);
    try {
      const result = await uc.test(tenantId, channel.id);
      if (result.ok) {
        const { key, variant } = TESTED[result.link ?? 'unchecked'];
        notify(t(key, { phone: result.displayPhone ?? channel.phoneNumberId }), variant);
      } else notify(t('channel.test.failed', { detail: result.error ?? '' }), 'error');
      reload();
    } catch (error) {
      fail(error);
    } finally {
      setTestingId(null);
    }
  }, [uc, tenantId, notify, t, reload, fail]);

  const confirmRemoval = useCallback(async () => {
    if (!pendingRemoval) return;
    try {
      await uc.remove(tenantId, pendingRemoval.id);
      notify(t('channel.removed'), 'success');
      reload();
    } catch (error) {
      fail(error);
    } finally {
      setPendingRemoval(null);
    }
  }, [pendingRemoval, uc, tenantId, notify, t, reload, fail]);

  const touched = editing !== null || form.name !== '' || form.phoneNumberId !== '';
  return {
    loading,
    cards,
    modalOpen,
    editing,
    form,
    issue: found && touched ? label(found) : null,
    canSave: found === null && !saving,
    saving,
    testingId,
    pendingRemoval,
    openNew,
    openEdit,
    closeModal,
    setText,
    setEnabled,
    save: useCallback(() => void save(), [save]),
    test: useCallback((channel: ConversationChannelView) => void test(channel), [test]),
    askRemoval: useCallback((channel: ConversationChannelView) => setPendingRemoval(channel), []),
    cancelRemoval: useCallback(() => setPendingRemoval(null), []),
    confirmRemoval: useCallback(() => void confirmRemoval(), [confirmRemoval]),
  };
};
