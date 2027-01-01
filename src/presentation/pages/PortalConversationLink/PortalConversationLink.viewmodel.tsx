import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorParamsOf } from '../../../domain/errors/LocalizedError';
import type { ConversationIdentityLinkView, ConversationLinkPreview } from '../../../domain/schema/conversation/conversation';
import { conversationLinkPath } from '../../../domain/schema/conversation/conversation';
import { makeMyConversationLinksUseCase } from '../../../domain/usecases/conversations/ConversationUseCases';
import { useDI } from '../../../infrastructure/di/useDI';
import { useAuth } from '../../../stores/useAuth';
import { usePortal } from '../../../stores/usePortal';
import { useLabel, useLocaleFormat, useT } from '../../shared/i18n/useT';

export interface PortalConversationLinkRow {
  id: string;
  title: string;
  meta: string;
}

export interface PortalConversationLinkViewModel {
  loading: boolean;
  error: string | null;
  notice: string | null;
  /** O link recebido na conversa, à espera do "é meu". */
  pending: ConversationLinkPreview | null;
  signedInAs: string;
  confirm: () => void;
  decline: () => void;
  rows: PortalConversationLinkRow[] | null;
  toRemove: PortalConversationLinkRow | null;
  requestRemove: (row: PortalConversationLinkRow) => void;
  cancelRemove: () => void;
  confirmRemove: () => void;
  busy: boolean;
}

export const usePortalConversationLinkViewModel = (): PortalConversationLinkViewModel => {
  const { tenantId = '' } = useParams<{ tenantId: string }>();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const { user } = useAuth();
  const { selectTenant } = usePortal();
  const { conversationService } = useDI();
  const t = useT('core.tenant');
  const label = useLabel();
  const { formatDate } = useLocaleFormat();
  const uc = useMemo(() => makeMyConversationLinksUseCase(conversationService), [conversationService]);

  const [pending, setPending] = useState<ConversationLinkPreview | null>(null);
  const [links, setLinks] = useState<ConversationIdentityLinkView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [toRemove, setToRemove] = useState<PortalConversationLinkRow | null>(null);
  const [busy, setBusy] = useState(false);

  // A marca e o tema são os do escritório do endereço.
  useEffect(() => { if (tenantId) selectTenant(tenantId); }, [tenantId, selectTenant]);

  const describe = useCallback((failure: unknown): string => {
    const message = failure instanceof Error ? failure.message : '';
    return message.startsWith('@') ? label(message, errorParamsOf(failure)) : t('portal.conversations.load-failed');
  }, [label, t]);

  useEffect(() => {
    let current = true;
    const request = token
      ? uc.preview(tenantId, token).then((value) => { if (current) setPending(value); })
      : uc.list(tenantId).then((value) => { if (current) setLinks(value); });
    request.catch((failure: unknown) => { if (current) setError(describe(failure)); });
    return () => { current = false; };
  }, [uc, tenantId, token, describe]);

  const run = useCallback((action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    action().catch((failure: unknown) => setError(describe(failure))).finally(() => setBusy(false));
  }, [describe]);

  const leave = useCallback(() => {
    setPending(null);
    // Sem o token no endereço: recarregar não tenta o mesmo link outra vez.
    navigate(conversationLinkPath(tenantId), { replace: true });
  }, [navigate, tenantId]);

  return {
    loading: !pending && !links && !error,
    error,
    notice,
    pending,
    signedInAs: user?.email ?? '',
    confirm: useCallback(() => run(async () => {
      await uc.confirm(tenantId, token);
      setNotice(t('portal.conversations.confirmed'));
      leave();
    }), [run, uc, tenantId, token, t, leave]),
    decline: leave,
    rows: useMemo(() => links && links.map((link) => ({
      id: link.contactId,
      title: [link.contactName, link.contactPhone].filter(Boolean).join(' · '),
      meta: t('portal.conversations.valid', { channel: link.channelName, when: formatDate(new Date(link.expiresAt)) }),
    })), [links, t, formatDate]),
    toRemove,
    requestRemove: setToRemove,
    cancelRemove: useCallback(() => setToRemove(null), []),
    confirmRemove: useCallback(() => {
      if (!toRemove) return;
      run(async () => {
        await uc.remove(tenantId, toRemove.id).finally(() => setToRemove(null));
        setLinks((current) => current && current.filter((link) => link.contactId !== toRemove.id));
        setNotice(t('portal.conversations.removed'));
      });
    }, [toRemove, run, uc, tenantId, t]),
    busy,
  };
};
