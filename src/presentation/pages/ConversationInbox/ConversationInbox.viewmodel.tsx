import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../infrastructure/di/useDI';
import { useAuth } from '../../../stores/useAuth';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useTenant } from '../../../stores/useTenant';
import { useLocaleFormat, useT } from '../../shared/i18n/useT';
import { makeConversationInboxUseCase } from '../../../domain/usecases/conversations/ConversationUseCases';
import type { ConversationThread, ConversationThreadStatus } from '../../../domain/schema/conversation/conversation';
import { CONVERSATION_OPEN_STATUSES, PERMISSION_CONVERSATIONS_REPLY } from '../../../domain/schema/conversation/conversation';

export type ConversationFilter = 'queue' | 'mine' | 'open' | 'closed';

const PAGE_SIZE = 50;
const STATUSES: Record<ConversationFilter, readonly ConversationThreadStatus[]> = {
  queue: ['queued'],
  mine: ['human'],
  open: CONVERSATION_OPEN_STATUSES,
  closed: ['closed'],
};

export interface ConversationRow {
  id: string;
  name: string;
  preview: string;
  when: string;
  status: string;
  channel: string;
  unread: number;
  selected: boolean;
}

export interface ConversationInboxViewModel {
  filters: { key: ConversationFilter; label: string; active: boolean }[];
  rows: ConversationRow[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  selectedId: string | null;
  setFilter: (filter: ConversationFilter) => void;
  showMore: () => void;
  select: (threadId: string) => void;
  back: () => void;
}

interface Loaded {
  key: string;
  threads: ConversationThread[];
  error: string | null;
}

export const useConversationInboxViewModel = (): ConversationInboxViewModel => {
  const { conversationService } = useDI();
  const { currentTenant } = useTenant();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const t = useT('core.conversations');
  const { formatDateTime } = useLocaleFormat();
  const uc = useMemo(() => makeConversationInboxUseCase(conversationService), [conversationService]);

  const tenantId = currentTenant?.id ?? '';
  const userId = user?.id ?? '';
  const canReply = can(PERMISSION_CONVERSATIONS_REPLY);

  const [chosen, setChosen] = useState<ConversationFilter | null>(null);
  const filter = chosen ?? (canReply ? 'queue' : 'open');
  const [max, setMax] = useState(PAGE_SIZE);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [selected, setSelected] = useState<{ tenantId: string; threadId: string } | null>(null);
  // A lista de outro filtro, ou de outro escritório, não aparece enquanto a nova não chega.
  const listKey = `${tenantId}/${filter}`;
  const selectedId = selected?.tenantId === tenantId ? selected.threadId : null;

  useEffect(() => {
    if (!tenantId || !userId) return undefined;
    return uc.watchThreads(
      tenantId,
      { statuses: STATUSES[filter], assigneeId: filter === 'mine' ? userId : null, max },
      (threads) => setLoaded({ key: listKey, threads, error: null }),
      (error) => setLoaded({ key: listKey, threads: [], error: error.message }),
    );
  }, [uc, tenantId, userId, filter, max, listKey]);

  const current = loaded?.key === listKey ? loaded : null;
  const rows = useMemo<ConversationRow[]>(() => (current?.threads ?? []).map((thread) => ({
    id: thread.id,
    name: thread.contactName || thread.contactPhone || '',
    preview: thread.preview || t('inbox.no-preview'),
    when: formatDateTime(new Date(thread.lastMessageAt)),
    status: t(`thread.status.${thread.status}`, { name: thread.assigneeName }),
    channel: thread.channelName,
    unread: thread.unread,
    selected: thread.id === selectedId,
  })), [current, selectedId, t, formatDateTime]);

  const filters = useMemo(() => {
    const keys: ConversationFilter[] = canReply ? ['queue', 'mine', 'open', 'closed'] : ['open', 'closed'];
    return keys.map((key) => ({ key, label: t(`inbox.filter.${key}`), active: key === filter }));
  }, [canReply, filter, t]);

  const setFilter = useCallback((next: ConversationFilter) => {
    setChosen(next);
    setMax(PAGE_SIZE);
  }, []);

  return {
    filters,
    rows,
    loading: current === null,
    error: current?.error ? t('inbox.load-failed', { detail: current.error }) : null,
    hasMore: (current?.threads.length ?? 0) >= max,
    selectedId,
    setFilter,
    showMore: useCallback(() => setMax((value) => value + PAGE_SIZE), []),
    select: useCallback((threadId: string) => setSelected({ tenantId, threadId }), [tenantId]),
    back: useCallback(() => setSelected(null), []),
  };
};
