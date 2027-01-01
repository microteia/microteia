import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDI } from '../../../infrastructure/di/useDI';
import { useAuth } from '../../../stores/useAuth';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useNotification } from '../../../stores/useNotification';
import { useTags } from '../../../stores/useTags';
import { useTenant } from '../../../stores/useTenant';
import { useWorkspace } from '../../../stores/useWorkspace';
import { useWorkspaceDevice } from '../../../stores/useWorkspaceDevice';
import { errorParamsOf } from '../../../domain/errors/LocalizedError';
import type { ConversationSituation } from '../../../domain/services/conversationInbox';
import { conversationSituation } from '../../../domain/services/conversationInbox';
import type { ConversationMove } from '../../../domain/repositories/IConversationService';
import { makeConversationInboxUseCase } from '../../../domain/usecases/conversations/ConversationUseCases';
import type { ConversationMessage, ConversationThread } from '../../../domain/schema/conversation/conversation';
import {
  CONVERSATION_NOTE_MAX_LENGTH,
  CONVERSATION_SERVICE_WINDOW_MS,
  CONVERSATION_TAGS_COLLECTION,
  CONVERSATION_THREADS_COLLECTION,
  CONVERSATION_TEXT_MAX_LENGTH,
  PERMISSION_CONVERSATIONS_MANAGE,
  PERMISSION_CONVERSATIONS_REPLY,
  conversationOfTab,
  isOpenThread,
  isServiceWindowOpen,
} from '../../../domain/schema/conversation/conversation';
import type { SearchSelectOption } from '../../components/ui/SearchSelect';
import type { BaseTag, TagStoreAdapter } from '../../components/ui/TagManager/TagManager.viewmodel';
import { useTagAdapter } from '../../shared/entityScreen/useTagAdapter';
import { useLabel, useLocaleFormat, useT } from '../../shared/i18n/useT';
import type { ConversationIdentityProps } from './ConversationIdentity';

export type ComposeMode = 'reply' | 'note';

export interface ConversationMessageRow {
  message: ConversationMessage;
  quoted: string | null;
  /** O dia, na primeira mensagem dele. */
  day: string | null;
  /** Continua a fala da mensagem anterior: não repete quem escreveu. */
  grouped: boolean;
}

export interface ViewConversationViewModel {
  state: 'loading' | 'gone' | 'ready';
  error: string | null;
  title: string;
  subtitle: string;
  status: string;
  situation: ConversationSituation;
  tags: BaseTag[];
  canTag: boolean;
  tagging: boolean;
  openTags: () => void;
  closeTags: () => void;
  threadId: string;
  tagAdapter: TagStoreAdapter;
  continuing: boolean;
  /** Quem só lê não pergunta quem é a pessoa: a resposta é de quem atende. */
  identity: ConversationIdentityProps | null;
  /** Da mais nova para a mais antiga: a lista é desenhada de baixo para cima. */
  messages: ConversationMessageRow[];
  hasOlder: boolean;
  showOlder: () => void;
  moves: { key: ConversationMove; label: string; primary: boolean }[];
  move: (move: ConversationMove) => void;
  busy: boolean;
  canTransfer: boolean;
  transferOptions: SearchSelectOption[] | null;
  openTransfer: () => void;
  closeTransfer: () => void;
  transferTo: (memberId: string) => void;
  canErase: boolean;
  erasing: boolean;
  askErase: () => void;
  cancelErase: () => void;
  confirmErase: () => void;
  canCompose: boolean;
  mode: ComposeMode;
  setMode: (mode: ComposeMode) => void;
  draft: string;
  maxLength: number;
  setDraft: (value: string) => void;
  /** Por que responder não está disponível agora, ou quanto tempo resta. */
  replyHint: { message: string; blocked: boolean } | null;
  canSend: boolean;
  send: () => void;
  /** Enter envia onde há teclado de verdade; no toque, quebra a linha. */
  onDraftKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  sendsOnEnter: boolean;
}

const PAGE_SIZE = 50;
const CLOCK_MS = 30_000;
const HOUR_MS = 3_600_000;
const GROUP_MS = 5 * 60_000;

const sameDay = (left: number, right: number): boolean => new Date(left).toDateString() === new Date(right).toDateString();

export const useViewConversationViewModel = (tabKey: string): ViewConversationViewModel => {
  const threadId = conversationOfTab(tabKey);
  const { conversationService } = useDI();
  const { currentTenant } = useTenant();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { notify } = useNotification();
  const t = useT('core.conversations');
  const { availableTagLists } = useTags();
  const { setTabTitle, closeTab, activePanelId } = useWorkspace();
  const sendsOnEnter = useWorkspaceDevice() !== 'phone';
  const { formatDay } = useLocaleFormat();
  const label = useLabel();
  const uc = useMemo(() => makeConversationInboxUseCase(conversationService), [conversationService]);

  const tenantId = currentTenant?.id ?? '';
  const userId = user?.id ?? '';
  const canReply = can(PERMISSION_CONVERSATIONS_REPLY);
  const canManage = can(PERMISSION_CONVERSATIONS_MANAGE);

  const [thread, setThread] = useState<ConversationThread | null | undefined>(undefined);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [max, setMax] = useState(PAGE_SIZE);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ComposeMode>('reply');
  const [draft, setDraftText] = useState('');
  const [transferOptions, setTransferOptions] = useState<SearchSelectOption[] | null>(null);
  const [erasing, setErasing] = useState(false);
  const [tagging, setTagging] = useState(false);
  // O mesmo texto reenviado depois de uma falha de rede leva o mesmo pedido: o servidor o reconhece.
  const requestId = useRef<string | null>(null);
  // Uma gravação de etiquetas por vez: duas em paralelo poderiam chegar trocadas, e a última é a que fica.
  const tagWrites = useRef<Promise<void>>(Promise.resolve());

  const fail = useCallback((failure: unknown) => {
    notify(label(failure instanceof Error ? failure.message : String(failure), errorParamsOf(failure)), 'error');
  }, [notify, label]);

  useEffect(() => {
    if (!tenantId) return undefined;
    return uc.watchThread(tenantId, threadId, setThread, (failure) => setError(failure.message));
  }, [uc, tenantId, threadId]);

  useEffect(() => {
    if (!tenantId) return undefined;
    return uc.watchMessages(tenantId, threadId, max, setMessages, (failure) => setError(failure.message));
  }, [uc, tenantId, threadId, max]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  const title = thread?.contactName || thread?.contactPhone || '';
  useEffect(() => {
    if (title) setTabTitle(tabKey, title);
  }, [tabKey, title, setTabTitle]);

  const mine = !!thread && thread.assigneeId === userId;
  const unread = thread?.unread ?? 0;
  useEffect(() => {
    if (!mine || unread === 0 || !tenantId) return undefined;
    const markRead = (): void => {
      // Falhar aqui só deixa a contagem de pé: não é motivo de aviso para quem está lendo.
      if (document.visibilityState === 'visible') uc.move(tenantId, threadId, 'markRead').catch(() => undefined);
    };
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => document.removeEventListener('visibilitychange', markRead);
  }, [mine, unread, uc, tenantId, threadId]);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }, [fail]);

  const open = !!thread && isOpenThread(thread.status);
  const held = open && thread.status === 'human';
  const mayAct = canReply && open && (!held || mine || canManage);

  const moves = useMemo<ViewConversationViewModel['moves']>(() => {
    if (!thread || !canReply) return [];
    if (!open) return [{ key: 'reopen', label: t('thread.reopen'), primary: true }];
    const list: ViewConversationViewModel['moves'] = [];
    if (!held) list.push({ key: 'claim', label: t('thread.claim'), primary: true });
    else if (!mine && canManage) list.push({ key: 'claim', label: t('thread.claim-from', { name: thread.assigneeName }), primary: false });
    if (held && mayAct) list.push({ key: 'release', label: t('thread.release'), primary: false });
    if (mayAct) list.push({ key: 'close', label: t('thread.close'), primary: false });
    return list;
  }, [thread, canReply, canManage, open, held, mine, mayAct, t]);

  const windowOpen = !!thread && isServiceWindowOpen(thread.lastInboundAt, now);
  const replyHint = useMemo<ViewConversationViewModel['replyHint']>(() => {
    if (!thread || mode !== 'reply') return null;
    if (!mine) return { message: t('thread.claim-to-reply'), blocked: true };
    if (!windowOpen) return { message: t('thread.window-closed'), blocked: true };
    const left = Math.max(0, thread.lastInboundAt + CONVERSATION_SERVICE_WINDOW_MS - now);
    return {
      message: t('thread.window', { hours: String(Math.floor(left / HOUR_MS)), minutes: String(Math.floor((left % HOUR_MS) / 60_000)) }),
      blocked: false,
    };
  }, [thread, mode, mine, windowOpen, now, t]);

  const rows = useMemo<ConversationMessageRow[]>(() => {
    const textOf = new Map(messages.map((message) => [message.id, message.text]));
    return messages.map((message, index) => {
      const before = messages[index + 1];
      const newDay = !before || !sameDay(before.sentAt, message.sentAt);
      return {
        message,
        quoted: message.replyTo ? textOf.get(message.replyTo) || null : null,
        day: newDay ? formatDay(new Date(message.sentAt), now) : null,
        grouped: !newDay && before.direction === message.direction && before.author.kind === message.author.kind
          && before.author.id === message.author.id && message.sentAt - before.sentAt < GROUP_MS,
      };
    });
  }, [messages, formatDay, now]);

  const tagIdsOf = useCallback(() => thread?.tagIds ?? [], [thread]);
  const setTags = useCallback((_id: string, tagIds: string[]) => {
    // A tela responde na hora; a escuta traz a verdade em seguida, inclusive quando a gravação falha.
    const before = thread?.tagIds ?? [];
    setThread((current) => (current ? { ...current, tagIds } : current));
    tagWrites.current = tagWrites.current.then(() => uc.setTags(tenantId, threadId, tagIds)).catch((failure) => {
      setThread((current) => (current ? { ...current, tagIds: before } : current));
      fail(failure);
    });
    return tagWrites.current;
  }, [thread, uc, tenantId, threadId, fail]);
  const tagAdapter = useTagAdapter(CONVERSATION_THREADS_COLLECTION, tagIdsOf, setTags, CONVERSATION_TAGS_COLLECTION);
  const hasTags = availableTagLists.some((list) => list.collection === CONVERSATION_TAGS_COLLECTION);

  const setDraft = useCallback((value: string) => {
    requestId.current = null;
    setDraftText(value);
  }, []);
  const changeMode = useCallback((next: ComposeMode) => {
    requestId.current = null;
    setMode(next);
  }, []);

  const text = draft.trim();
  const canSend = text !== '' && !busy && !replyHint?.blocked;
  const send = useCallback(() => {
    if (!canSend) return;
    requestId.current ??= crypto.randomUUID();
    const id = requestId.current;
    void run(async () => {
      if (mode === 'note') await uc.note(tenantId, threadId, id, text);
      else if (!(await uc.reply(tenantId, threadId, id, text))) notify(t('compose.not-delivered'), 'error');
      setDraft('');
    });
  }, [canSend, run, mode, uc, tenantId, threadId, text, notify, t, setDraft]);

  const onDraftKeyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!sendsOnEnter || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }, [sendsOnEnter, send]);

  const openTransfer = useCallback(() => void run(async () => {
    const agents = await uc.agents(tenantId);
    setTransferOptions(agents.filter((agent) => agent.id !== thread?.assigneeId).map((agent) => ({ value: agent.id, label: agent.name || agent.id })));
  }), [run, uc, tenantId, thread?.assigneeId]);
  const closeTransfer = useCallback(() => setTransferOptions(null), []);
  const transferTo = useCallback((memberId: string) => {
    if (!memberId) return;
    void run(async () => {
      await uc.transfer(tenantId, threadId, memberId);
      setTransferOptions(null);
    });
  }, [run, uc, tenantId, threadId]);

  const confirmErase = useCallback(() => void run(async () => {
    await uc.eraseContact(tenantId, threadId);
    notify(t('thread.erased'), 'success');
    setErasing(false);
    closeTab(tabKey, activePanelId ?? 'main');
  }), [run, uc, tenantId, threadId, notify, t, closeTab, tabKey, activePanelId]);

  return {
    state: thread === undefined ? 'loading' : thread === null ? 'gone' : 'ready',
    error: error ? t('inbox.load-failed', { detail: error }) : null,
    title,
    subtitle: [thread?.contactName ? thread.contactPhone : null, thread?.channelName].filter(Boolean).join(' · '),
    status: thread ? t(mine && held ? 'thread.status.mine' : `thread.status.${thread.status}`, { name: thread.assigneeName }) : '',
    situation: thread ? conversationSituation(thread, userId) : 'closed',
    tags: tagAdapter.getAppliedTags(threadId),
    canTag: canReply && hasTags && !!thread,
    tagging,
    openTags: useCallback(() => setTagging(true), []),
    closeTags: useCallback(() => setTagging(false), []),
    threadId,
    tagAdapter,
    continuing: open && thread.continuationOf !== null,
    identity: canReply ? { threadId, revision: messages[0]?.id ?? '', canAsk: open && mine && windowOpen } : null,
    messages: rows,
    hasOlder: messages.length >= max,
    showOlder: useCallback(() => setMax((value) => value + PAGE_SIZE), []),
    moves,
    move: useCallback((next: ConversationMove) => void run(() => uc.move(tenantId, threadId, next)), [run, uc, tenantId, threadId]),
    busy,
    canTransfer: mayAct,
    transferOptions,
    openTransfer,
    closeTransfer,
    transferTo,
    canErase: canManage,
    erasing,
    askErase: useCallback(() => setErasing(true), []),
    cancelErase: useCallback(() => setErasing(false), []),
    confirmErase,
    canCompose: canReply && open,
    mode,
    setMode: changeMode,
    draft,
    maxLength: mode === 'note' ? CONVERSATION_NOTE_MAX_LENGTH : CONVERSATION_TEXT_MAX_LENGTH,
    setDraft,
    replyHint,
    canSend,
    send,
    onDraftKeyDown,
    sendsOnEnter,
  };
};
