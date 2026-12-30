import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDI } from '../../../infrastructure/di/useDI';
import { useAuth } from '../../../stores/useAuth';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useTags } from '../../../stores/useTags';
import { useTenant } from '../../../stores/useTenant';
import { useWorkspace } from '../../../stores/useWorkspace';
import { useWorkspaceDevice } from '../../../stores/useWorkspaceDevice';
import { useLocaleFormat, useT } from '../../shared/i18n/useT';
import type { FilterDef, FilterToken } from '../../components/ui/CompositeFilter';
import type { Tag } from '../../../domain/entities';
import type { ConversationPage, ConversationSituation } from '../../../domain/services/conversationInbox';
import {
  CONVERSATION_SITUATIONS,
  conversationSituation,
  matchesConversationFilter,
  mergeConversationPages,
  planConversationQueries,
} from '../../../domain/services/conversationInbox';
import { makeConversationInboxUseCase } from '../../../domain/usecases/conversations/ConversationUseCases';
import { CONVERSATION_TAGS_COLLECTION, PERMISSION_CONVERSATIONS_REPLY, conversationTabKey } from '../../../domain/schema/conversation/conversation';

const PAGE_SIZE = 50;
/** A lista é ao vivo e cada página relê a anterior: dali para trás, quem procura usa o filtro. */
const MAX_THREADS = 500;
const CLOCK_MS = 60_000;

export interface ConversationRow {
  id: string;
  name: string;
  preview: string;
  when: string;
  status: string;
  situation: ConversationSituation;
  /** Só quando há mais de um canal na lista. */
  channel: string | null;
  tags: Tag[];
  unread: number;
}

export interface ConversationInboxViewModel {
  onPhone: boolean;
  filterDefs: FilterDef[];
  filterTokens: FilterToken[];
  setFilterTokens: (tokens: FilterToken[]) => void;
  rows: ConversationRow[];
  loading: boolean;
  error: string | null;
  windowNotice: string | null;
  loadMoreRef: React.RefObject<HTMLDivElement | null>;
  open: (threadId: string) => void;
}

interface Loaded {
  key: string;
  pages: Record<number, ConversationPage>;
  error: string | null;
}

const valuesOf = (tokens: readonly FilterToken[], key: string): string[] =>
  tokens.filter((token) => token.key === key).flatMap((token) => token.values).filter((value) => value !== '');

const isSituation = (value: string): value is ConversationSituation =>
  (CONVERSATION_SITUATIONS as readonly string[]).includes(value);

export const useConversationInboxViewModel = (): ConversationInboxViewModel => {
  const { conversationService } = useDI();
  const { currentTenant } = useTenant();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { availableTagLists, getTags } = useTags();
  const { openTab } = useWorkspace();
  const onPhone = useWorkspaceDevice() === 'phone';
  const t = useT('core.conversations');
  const { formatShortWhen } = useLocaleFormat();
  const uc = useMemo(() => makeConversationInboxUseCase(conversationService), [conversationService]);

  const tenantId = currentTenant?.id ?? '';
  const userId = user?.id ?? '';
  const canReply = can(PERMISSION_CONVERSATIONS_REPLY);

  const [chosen, setChosen] = useState<FilterToken[] | null>(null);
  const [max, setMax] = useState(PAGE_SIZE);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Abre no que pede ação: as minhas e a fila. Quem só lê não tem "minhas", e abre nas que estão em andamento.
  const filterTokens = useMemo<FilterToken[]>(
    () => chosen ?? [{ key: 'situation', values: canReply ? ['mine', 'queue'] : ['queue', 'others'] }],
    [chosen, canReply],
  );
  const filter = useMemo(() => ({
    situations: valuesOf(filterTokens, 'situation').filter(isSituation),
    channelIds: valuesOf(filterTokens, 'channel'),
    tagIds: valuesOf(filterTokens, 'tags'),
    search: valuesOf(filterTokens, 'search').join(' '),
  }), [filterTokens]);

  const situationKey = filter.situations.join();
  const tagKey = filter.tagIds.join();
  const listKey = `${tenantId}/${situationKey}/${tagKey}`;
  // Pelas chaves, e não pelo filtro: digitar na busca não refaz a leitura.
  const queries = useMemo(() => planConversationQueries({
    situations: situationKey.split(',').filter(isSituation),
    tagIds: tagKey ? tagKey.split(',') : [],
  }, userId, max), [situationKey, tagKey, userId, max]);

  useEffect(() => {
    if (!tenantId || !userId) return undefined;
    const update = (change: (current: Loaded) => Loaded): void =>
      setLoaded((current) => change(current?.key === listKey ? current : { key: listKey, pages: {}, error: null }));
    const stops = queries.map((query, index) => uc.watchThreads(
      tenantId,
      query,
      (threads) => update((current) => ({ ...current, error: null, pages: { ...current.pages, [index]: { threads, max: query.max } } })),
      (error) => update((current) => ({ ...current, error: error.message })),
    ));
    return () => stops.forEach((stop) => stop());
  }, [uc, tenantId, userId, queries, listKey]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  const current = loaded?.key === listKey ? loaded : null;
  const pages = useMemo(() => Object.values(current?.pages ?? {}), [current]);
  const merged = useMemo(() => mergeConversationPages(pages), [pages]);
  const loading = !current?.error && pages.length < queries.length;
  // Enquanto a página pedida não chega, a que está na tela é a de antes: pedir outra pediria duas.
  const settled = pages.every((page) => page.max === max);
  const canLoadMore = !loading && settled && merged.hasMore && max < MAX_THREADS;

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!canLoadMore || !target || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setMax((value) => value + PAGE_SIZE);
    }, { rootMargin: '400px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [canLoadMore, max]);

  const hasTags = availableTagLists.some((list) => list.collection === CONVERSATION_TAGS_COLLECTION);
  const tags = getTags(CONVERSATION_TAGS_COLLECTION);
  const channels = useMemo(
    () => new Map(merged.threads.map((thread) => [thread.channelId, thread.channelName])),
    [merged],
  );

  const rows = useMemo<ConversationRow[]>(() => merged.threads
    .filter((thread) => matchesConversationFilter(thread, filter, userId))
    .map((thread) => {
      const situation = conversationSituation(thread, userId);
      return {
        id: thread.id,
        name: thread.contactName || thread.contactPhone || '',
        preview: thread.preview || t('inbox.no-preview'),
        when: formatShortWhen(new Date(thread.lastMessageAt), now),
        status: t(situation === 'mine' ? 'thread.status.mine' : `thread.status.${thread.status}`, { name: thread.assigneeName }),
        situation,
        channel: channels.size > 1 ? thread.channelName : null,
        tags: tags.filter((tag) => thread.tagIds?.includes(tag.id)),
        unread: thread.unread,
      };
    }), [merged, filter, userId, channels, tags, now, t, formatShortWhen]);

  const filterDefs = useMemo<FilterDef[]>(() => [
    {
      key: 'situation', label: t('inbox.filter.situation'), type: 'multiselect',
      options: CONVERSATION_SITUATIONS.filter((one) => canReply || one !== 'mine').map((one) => ({ value: one, label: t(`inbox.filter.${one}`) })),
    },
    ...(hasTags ? [{
      key: 'tags', label: t('inbox.filter.tags'), type: 'multiselect' as const,
      options: tags.map((tag) => ({ value: tag.id, label: tag.name, color: tag.color })),
    }] : []),
    {
      key: 'channel', label: t('inbox.filter.channel'), type: 'multiselect',
      options: [...channels].map(([value, name]) => ({ value, label: name })),
    },
    { key: 'search', label: t('inbox.filter.search'), type: 'text', placeholder: t('inbox.filter.search.placeholder') },
  ], [t, canReply, hasTags, tags, channels]);

  const setFilterTokens = useCallback((next: FilterToken[]) => {
    setChosen(next);
    setMax(PAGE_SIZE);
  }, []);

  const narrowed = filter.search !== '' || filter.channelIds.length > 0;
  return {
    onPhone,
    filterDefs,
    filterTokens,
    setFilterTokens,
    rows,
    loading,
    error: current?.error ? t('inbox.load-failed', { detail: current.error }) : null,
    windowNotice: merged.hasMore && (narrowed || max >= MAX_THREADS) ? t('inbox.window', { count: String(merged.threads.length) }) : null,
    loadMoreRef,
    open: useCallback((threadId: string) => openTab(conversationTabKey(threadId)), [openTab]),
  };
};
