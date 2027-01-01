import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../../../../infrastructure/di/useDI';
import { useInstalledExtensions } from '../../../../../../stores/useInstalledExtensions';
import { useNotification } from '../../../../../../stores/useNotification';
import { useTenant } from '../../../../../../stores/useTenant';
import type { ConversationIdentityLinkView } from '../../../../../../domain/schema/conversation/conversation';
import { CONVERSATION_MANAGE_FUNCTION } from '../../../../../../domain/schema/conversation/conversationBackend';
import { makeManageConversationLinksUseCase } from '../../../../../../domain/usecases/conversations/ConversationUseCases';
import { useLocaleFormat, useT } from '../../../../../shared/i18n/useT';
import { PORTAL_LIST_PAGE_SIZE, type PortalPagedList } from '../../usePortalPagedList';

export interface PortalConversationLinkRow {
  id: string;
  name: string;
  method: string;
  meta: string;
}

export interface PortalConversationLinkListViewModel {
  /** Sem as conversas ligadas, ou sem vínculo nenhum, a lista nem aparece. */
  visible: boolean;
  list: Omit<PortalPagedList<unknown>, 'items' | 'isEmpty'> & { count: number };
  rows: PortalConversationLinkRow[];
  toRemove: PortalConversationLinkRow | null;
  requestRemove: (row: PortalConversationLinkRow) => void;
  cancelRemove: () => void;
  confirmRemove: () => Promise<void>;
}

export const usePortalConversationLinkListViewModel = (): PortalConversationLinkListViewModel => {
  const t = useT('core.tenant');
  const { formatDate } = useLocaleFormat();
  const { conversationService } = useDI();
  const { currentTenant } = useTenant();
  const { installed } = useInstalledExtensions();
  const { notify } = useNotification();
  const uc = useMemo(() => makeManageConversationLinksUseCase(conversationService), [conversationService]);
  // A function só existe onde a extensão que a reivindica está instalada.
  const enabled = installed.some((one) => one.active && one.package.manifest.backend?.functions?.includes(CONVERSATION_MANAGE_FUNCTION));
  const tenantId = enabled ? currentTenant?.id ?? null : null;

  const [loaded, setLoaded] = useState<{ tenantId: string; links: ConversationIdentityLinkView[] } | null>(null);
  const [search, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [toRemove, setToRemove] = useState<PortalConversationLinkRow | null>(null);

  useEffect(() => {
    if (!tenantId) return undefined;
    let current = true;
    uc.list(tenantId).then(
      (links) => { if (current) setLoaded({ tenantId, links }); },
      (error: unknown) => {
        console.error('[PortalConversationLinkList] load error:', error);
        if (current) notify(t('portal.conversations.load-failed'), 'error');
      },
    );
    return () => { current = false; };
  }, [uc, tenantId, notify, t]);

  const links = useMemo(() => (loaded && loaded.tenantId === tenantId ? loaded.links : []), [loaded, tenantId]);
  const term = search.trim().toLowerCase();
  const found = useMemo(() => links.filter((link) => link.guestEmail.toLowerCase().startsWith(term)), [links, term]);
  const rows = useMemo(() => found.slice((page - 1) * PORTAL_LIST_PAGE_SIZE, page * PORTAL_LIST_PAGE_SIZE).map((link) => ({
    id: link.contactId,
    name: link.guestName,
    method: t(`portal.conversation-links.method.${link.method}`),
    meta: t('portal.conversation-links.meta', {
      email: link.guestEmail,
      contact: [link.contactName, link.contactPhone].filter(Boolean).join(' '),
      channel: link.channelName,
      when: formatDate(new Date(link.expiresAt)),
    }),
  })), [found, page, t, formatDate]);

  const confirmRemove = useCallback(async () => {
    if (!tenantId || !toRemove) return;
    try {
      await uc.remove(tenantId, toRemove.id);
      setLoaded((current) => current && { ...current, links: current.links.filter((link) => link.contactId !== toRemove.id) });
      setPage(1);
      notify(t('portal.conversations.removed'), 'success');
    } catch {
      notify(t('portal.failed'), 'error');
    } finally {
      setToRemove(null);
    }
  }, [uc, tenantId, toRemove, notify, t]);

  return {
    visible: links.length > 0,
    list: {
      loading: false,
      search,
      setSearch: useCallback((value: string) => { setSearchText(value); setPage(1); }, []),
      term,
      page,
      hasPrevious: page > 1,
      hasNext: found.length > page * PORTAL_LIST_PAGE_SIZE,
      previous: useCallback(() => setPage((value) => value - 1), []),
      next: useCallback(() => setPage((value) => value + 1), []),
      count: rows.length,
    },
    rows,
    toRemove,
    requestRemove: setToRemove,
    cancelRemove: useCallback(() => setToRemove(null), []),
    confirmRemove,
  };
};
