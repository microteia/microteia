import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useAuth } from '../../../../stores/useAuth';
import { useTenant } from '../../../../stores/useTenant';
import { useWorkspaceDock } from '../../../../stores/useWorkspaceDock';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { useWorkingContainer } from '../../../../stores/useWorkingContainer';
import { useAuthorization } from '../../../../stores/useAuthorization';
import { loadOpenConversation, saveOpenConversation } from '../../../../stores/assistantSession';
import { workspaceSessionScope } from '../../../../stores/workspaceSession';
import { PERMISSION_AI_MANAGE } from '../../../../domain/schema/access';
import { useLabel, useT } from '../../../shared/i18n/useT';
import { useSettingValue } from '../../../shared/settings/useSettingValue';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import type { AssistantConversation } from '../../../../domain/repositories/IAssistantRepository';
import type {
  AssistantMessageRecord,
  AssistantPendingCall,
  AssistantStreamChunk,
  AssistantTurnRequest,
} from '../../../../domain/schema/assistant/assistantConversation';
import { ASSISTANT_WRITE_MODE_SETTING } from '../../../../domain/schema/assistant/assistantConversation';
import {
  makeDeleteAssistantConversationUseCase,
  makeRenameAssistantConversationUseCase,
  makeSendAssistantTurnUseCase,
  makeStopAssistantTurnUseCase,
  makeSubscribeToAssistantConversationsUseCase,
  makeSubscribeToAssistantMessagesUseCase,
} from '../../../../domain/usecases/assistant/AssistantUseCases';
import {
  ASSISTANT_DOCK_PANEL_KEY,
  ASSISTANT_NEW_CONVERSATION_INTENT,
  ASSISTANT_SLASH_COMMANDS,
  EMPTY_DRAFT,
  applyAssistantChunk,
  buildAssistantItems,
  parseSlashCommand,
  type AssistantDraft,
  type AssistantItem,
  type AssistantQuestion,
  type AssistantToolStatus,
} from '../assistantItems';
import { useAssistantFiles } from '../useAssistantFiles';
import { useAssistantSkills } from '../useAssistantSkills';
import type { AssistantFilesController } from '../useAssistantFiles';
import { useAssistantView } from '../useAssistantView';
import { storeEvents, StoreEvents } from '../../../../infrastructure/events/StoreEventEmitter';
import type { AssistantMessageLabels } from '../AssistantMessage';
import type { AssistantComposerCommand } from '../AssistantComposer/AssistantComposer.viewmodel';

export interface AssistantConversationOption {
  id: string;
  title: string;
  active: boolean;
}

export interface AssistantApprovalItem {
  call: AssistantPendingCall;
  label: string;
  /** O nome com que foi enviado o arquivo que a chamada anexa; `null` quando ela não anexa nenhum. */
  fileName: string | null;
}

export interface AssistantPanelViewModel {
  title: string;
  hasConversation: boolean;
  conversations: AssistantConversationOption[];
  historyOpen: boolean;
  items: AssistantItem[];
  labels: AssistantMessageLabels;
  notices: string[];
  error: string | null;
  /** Atalho para Conexões de IA quando o erro é falta de conexão — `null` para quem não gerencia a IA. */
  openAISettings: (() => void) | null;
  /** Este painel está com uma pergunta aberta. */
  busy: boolean;
  /** A conversa está sendo respondida — por este painel, ou por uma pergunta feita antes de recarregar. */
  answering: boolean;
  stopping: boolean;
  compacting: boolean;
  /** A conversa escolhida ainda não chegou: nem vazia, nem nova. */
  opening: boolean;
  showThinking: boolean;
  readOnly: boolean;
  approvals: AssistantApprovalItem[];
  /** O escritório deixa o assistente gravar sozinho, e mesmo assim esta conversa pede aprovação (#162). */
  approvalForced: boolean;
  files: AssistantFilesController;
  /** O que vai junto da próxima pergunta, pelo nome; `null` quando nada vai. */
  viewLabel: string | null;
  dismissView: () => void;
  commands: AssistantComposerCommand[];
  loadSkills: () => void;
  /** Callback ref da lista: o elemento fica num ref interno, lido só em efeito e em handler. */
  attachList: (element: HTMLDivElement | null) => void;
  attachApproval: (element: HTMLDivElement | null) => void;
  renameOpen: boolean;
  renameValue: string;
  deleteOpen: boolean;
  deleting: boolean;
  toggleHistory: () => void;
  selectConversation: (id: string) => void;
  newConversation: () => void;
  send: (text: string) => void;
  stop: () => void;
  approve: () => void;
  reject: () => void;
  dismissError: () => void;
  onListScroll: () => void;
  openRename: () => void;
  changeRename: (value: string) => void;
  confirmRename: () => Promise<void>;
  cancelRename: () => void;
  openDelete: () => void;
  confirmDelete: () => Promise<void>;
  cancelDelete: () => void;
}

/** O quanto do fim da lista ainda conta como "no fim": quem subiu para ler não é arrastado de volta. */
const STICK_THRESHOLD_PX = 48;

const TOOL_KEY_PREFIX = 'core.assistant/tool.';

/**
 * As recusas que só se resolvem cadastrando (ou corrigindo) a conexão de IA do escritório. O motivo
 * sozinho não diz onde ir; com elas, a tela aponta o caminho — como já fazem o Processador de Dados e
 * o Desenho de Relatório.
 */
const AI_SETUP_FAILURES: ReadonlySet<string> = new Set([
  '@core.automation/ai.no-default-connection',
  '@core.automation/ai.default-key-missing',
  '@core.automation/ai.connection-not-found',
  '@core.assistant/error.provider-unsupported',
]);

interface PanelError {
  text: string;
  /** A falha pede uma conexão de IA: a tela mostra o caminho até ela. */
  setup: boolean;
}

export const useAssistantPanelViewModel = (): AssistantPanelViewModel => {
  const { assistantRepository } = useDI();
  const { user } = useAuth();
  const { currentTenant } = useTenant();
  const t = useT('core.assistant');
  const label = useLabel();
  const writeMode = useSettingValue(ASSISTANT_WRITE_MODE_SETTING);
  const { subscribeIntent } = useWorkspaceDock();
  const { openTab } = useWorkspace();
  const { can } = useAuthorization();
  const canManageAI = can(PERMISSION_AI_MANAGE);

  const tenantId = currentTenant?.id ?? '';
  const userId = user?.id ?? '';
  const sessionScope = workspaceSessionScope(user?.id, currentTenant?.id);

  const uc = useMemo(() => ({
    subscribeConversations: makeSubscribeToAssistantConversationsUseCase(assistantRepository),
    subscribeMessages: makeSubscribeToAssistantMessagesUseCase(assistantRepository),
    send: makeSendAssistantTurnUseCase(assistantRepository),
    stop: makeStopAssistantTurnUseCase(assistantRepository),
    rename: makeRenameAssistantConversationUseCase(assistantRepository),
    remove: makeDeleteAssistantConversationUseCase(assistantRepository),
  }), [assistantRepository]);

  const [conversationsState, setConversationsState] = useState<{ tenantId: string; list: AssistantConversation[]; at: number }>({ tenantId: '', list: [], at: 0 });
  // A conversa escolhida vale para o escritório em que foi escolhida: trocar de escritório volta à vazia.
  // `restored` é a lembrada pelo aparelho, que só vale se ainda existir.
  const [selection, setSelection] = useState<{ tenantId: string; id: string; restored?: true } | null>(() => {
    const id = loadOpenConversation(sessionScope, Date.now());
    return id ? { tenantId, id, restored: true } : null;
  });
  const [messagesState, setMessagesState] = useState<{ id: string; records: AssistantMessageRecord[] } | null>(null);
  const [draft, setDraft] = useState<AssistantDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const [error, setError] = useState<PanelError | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [renameState, setRenameState] = useState<{ open: boolean; value: string }>({ open: false, value: '' });
  const [deleteState, setDeleteState] = useState<{ open: boolean; deleting: boolean }>({ open: false, deleting: false });

  // A conversa a que se pediu para parar; '' é a nova, que ainda não tem id.
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  // `conversationId` só depois que o servidor TOMOU a conversa (`start`): pedir antes acharia uma conversa
  // parada, e o pedido se perderia.
  const turnRef = useRef<{ conversationId: string | null; stopWanted: boolean; stopRequest: Promise<void> | null }>(
    { conversationId: null, stopWanted: false, stopRequest: null },
  );
  const textBufferRef = useRef('');
  const frameRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const attachList = useCallback((element: HTMLDivElement | null) => {
    listRef.current = element;
  }, []);
  const approvalRef = useRef<HTMLDivElement | null>(null);
  const attachApproval = useCallback((element: HTMLDivElement | null) => {
    approvalRef.current = element;
  }, []);
  const stickRef = useRef(true);

  const selectedId = selection?.tenantId === tenantId ? selection.id : null;
  const conversations = useMemo(
    () => (conversationsState.tenantId === tenantId ? conversationsState.list : []),
    [conversationsState, tenantId],
  );
  const records = useMemo(
    () => (selectedId && messagesState?.id === selectedId ? messagesState.records : []),
    [selectedId, messagesState],
  );
  const conversation = useMemo(
    () => conversations.find((one) => one.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  useEffect(() => {
    if (!tenantId || !userId) return;
    return uc.subscribeConversations.execute(tenantId, userId, (list) => {
      setConversationsState({ tenantId, list, at: Date.now() });
      // Apagada em outro aparelho: a próxima pergunta iria para uma conversa que não existe.
      setSelection((current) => (current?.restored && !list.some((one) => one.id === current.id) ? null : current));
    });
  }, [tenantId, userId, uc]);

  useEffect(() => {
    if (!tenantId || !selectedId) return;
    return uc.subscribeMessages.execute(tenantId, selectedId, (list) => setMessagesState({ id: selectedId, records: list }));
  }, [tenantId, selectedId, uc]);

  // `busy` entra para o prazo contar da última pergunta, e não de quando a conversa foi aberta.
  useEffect(() => {
    saveOpenConversation(sessionScope, selectedId, Date.now());
  }, [sessionScope, selectedId, busy]);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
  }, []);

  // Os pedaços de texto chegam um por token; a tela se redesenha uma vez por quadro, não por token.
  const flushText = useCallback(() => {
    frameRef.current = null;
    const text = textBufferRef.current;
    textBufferRef.current = '';
    if (text) setDraft((current) => applyAssistantChunk(current, { t: 'text', d: text }));
  }, []);

  const describeFailure = useCallback((failure: unknown): PanelError => {
    const message = failure instanceof Error ? failure.message : String(failure);
    if (!message.startsWith('@')) return { text: t('panel.action-failed', { detail: message }), setup: false };
    const detail = label(message, errorParamsOf(failure));
    if (!AI_SETUP_FAILURES.has(message)) return { text: detail, setup: false };
    return { text: t(canManageAI ? 'panel.ai-setup' : 'panel.ai-setup.ask', { detail }), setup: true };
  }, [label, t, canManageAI]);

  // A falha do pedido não finge que parou: a resposta segue na tela, e dá para pedir de novo.
  const requestStop = useCallback(async (conversationId: string) => {
    setStoppingId(conversationId);
    try {
      await uc.stop.execute(tenantId, conversationId);
    } catch (failure) {
      setStoppingId(null);
      setError(describeFailure(failure));
    }
  }, [uc, tenantId, describeFailure]);

  const onChunk = useCallback((chunk: AssistantStreamChunk) => {
    if (chunk.t === 'text') {
      textBufferRef.current += chunk.d;
      if (frameRef.current === null) frameRef.current = requestAnimationFrame(flushText);
      return;
    }
    // O texto que chegou antes deste pedaço entra antes dele: um `saved` fecha o segmento que ele terminou.
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    flushText();
    switch (chunk.t) {
      case 'start':
        setSelection({ tenantId, id: chunk.conversationId });
        turnRef.current.conversationId = chunk.conversationId;
        if (turnRef.current.stopWanted && !turnRef.current.stopRequest) {
          turnRef.current.stopRequest = requestStop(chunk.conversationId);
        }
        break;
      case 'compacting':
        setCompacting(true);
        break;
      case 'notice':
        setCompacting(false);
        setNotices((current) => [...current, label(chunk.message, chunk.params)]);
        break;
      default:
        setDraft((current) => applyAssistantChunk(current, chunk));
    }
  }, [flushText, label, tenantId, requestStop]);

  // A escolha da barra do topo viaja em CADA pergunta (#111): trocar de container no meio da conversa
  // vale a partir da próxima, como na lista e no relatório ao lado.
  const { selectedId: workingContainer } = useWorkingContainer();
  const { view: openView, label: openViewLabel, dismiss: dismissView } = useAssistantView();

  const addNotice = useCallback((text: string) => setNotices((current) => [...current, text]), []);
  const files = useAssistantFiles(assistantRepository, tenantId, userId, addNotice);
  const { take: takeFiles, restore: restoreFiles } = files;

  const { skills, load: loadSkills } = useAssistantSkills(assistantRepository, tenantId);

  const runTurn = useCallback(async (request: Omit<AssistantTurnRequest, 'tenantId'>, pendingUser: AssistantQuestion | null) => {
    if (!tenantId || abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    turnRef.current = { conversationId: null, stopWanted: false, stopRequest: null };
    setStoppingId(null);
    stickRef.current = true;
    setBusy(true);
    setError(null);
    setNotices([]);
    setDraft({ ...EMPTY_DRAFT, pendingUser });
    try {
      await uc.send.execute(
        { tenantId, ...request, ...(workingContainer ? { container: workingContainer } : {}) },
        onChunk,
        controller.signal,
      );
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(describeFailure(failure));
        // Sem `start` o servidor não aceitou a pergunta: os arquivos dela voltam ao campo, para tentar de novo.
        if (pendingUser && pendingUser.files.length > 0 && turnRef.current.conversationId === null) {
          restoreFiles(pendingUser.files);
          setDraft((current) => ({ ...current, pendingUser: pendingUser.text ? { text: pendingUser.text, files: [] } : null }));
        }
      }
    } finally {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      flushText();
      // O segmento ainda aberto (interrompido, ou cortado por erro) é gravado pelo servidor e chega
      // pelo snapshot; mantê-lo aqui o mostraria duas vezes.
      setDraft((current) => ({ ...current, segments: current.segments.filter((segment) => segment.seq !== null) }));
      // Um pedido de parar ainda a caminho pararia a PRÓXIMA pergunta desta conversa.
      await turnRef.current.stopRequest;
      abortRef.current = null;
      // A gravação é do servidor: sem isto, o que soma registros nesta tela continuaria com o número de antes.
      if (request.approvals || writeMode === 'auto') storeEvents.emit(StoreEvents.RECORDS_UPDATED);
      setBusy(false);
      setCompacting(false);
    }
  }, [tenantId, uc, onChunk, describeFailure, flushText, workingContainer, restoreFiles, writeMode]);

  const resetView = useCallback(() => {
    setDraft(EMPTY_DRAFT);
    setNotices([]);
    setError(null);
    setHistoryOpen(false);
    stickRef.current = true;
  }, []);

  const newConversation = useCallback(() => {
    if (busy) return;
    setSelection(null);
    resetView();
  }, [busy, resetView]);

  // O pedido que chega do ⌘K ("nova conversa") — assinado como evento externo, e não lido no render.
  useEffect(
    () => subscribeIntent(ASSISTANT_DOCK_PANEL_KEY, (intent) => {
      if (intent === ASSISTANT_NEW_CONVERSATION_INTENT) newConversation();
    }),
    [subscribeIntent, newConversation],
  );

  const selectConversation = useCallback((id: string) => {
    if (busy) return;
    setSelection({ tenantId, id });
    resetView();
  }, [busy, tenantId, resetView]);

  const ask = useCallback((text: string) => {
    if (abortRef.current) return;
    const sent = takeFiles();
    void runTurn({
      conversationId: selectedId ?? undefined,
      ...(text ? { message: text } : {}),
      ...(sent.length > 0 ? { files: sent.map((file) => file.uploadId) } : {}),
      ...(openView ? { view: openView } : {}),
    }, { text, files: sent });
  }, [runTurn, selectedId, openView, takeFiles]);

  // O texto vai como a pessoa o escreveu: é o prompt que diz ao modelo que a barra pede uma skill.
  const askSkill = useCallback(async (name: string) => {
    setError(null);
    try {
      const reachable = await loadSkills();
      if (reachable.some(({ command }) => command === name)) ask(`/${name}`);
      else setNotices([t('command.unknown', { command: name })]);
    } catch (failure) {
      setError(describeFailure(failure));
    }
  }, [loadSkills, ask, describeFailure, t]);

  const send = useCallback((text: string) => {
    const parsed = parseSlashCommand(text);
    if (!parsed) {
      ask(text);
      return;
    }
    switch (parsed.command) {
      case 'new':
        newConversation();
        break;
      case 'compact':
        if (selectedId) void runTurn({ conversationId: selectedId, command: 'compact' }, null);
        else setNotices([t('command.compact.nothing')]);
        break;
      case 'help':
        setNotices([t('command.help.text')]);
        break;
      default:
        void askSkill(parsed.name);
    }
  }, [runTurn, selectedId, newConversation, ask, askSkill, t]);

  // A pergunta feita antes de o app ser recarregado continua no servidor: sem este aviso, a tela mostraria só a
  // pergunta, como se ninguém fosse responder. A trava vencida é de uma execução que morreu.
  const leaseUntil = conversation?.status === 'running' ? conversation.leaseUntil ?? 0 : 0;
  const answeringElsewhere = !busy && leaseUntil > conversationsState.at;
  useEffect(() => {
    if (!answeringElsewhere) return undefined;
    // A execução que morreu não avisa ninguém: sem reler o relógio, o campo ficaria preso em "Parar".
    const timer = setTimeout(() => setConversationsState((current) => ({ ...current, at: Date.now() })), Math.max(0, leaseUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [answeringElsewhere, leaseUntil]);

  const answering = busy || answeringElsewhere;
  const stopping = answering && stoppingId !== null && stoppingId === (selectedId ?? '');

  // O servidor já soltou a conversa, e a conexão não disse: a rede do celular trocou no meio.
  const released = conversation !== null && conversation.status !== 'running';
  useEffect(() => {
    if (stopping && released && turnRef.current.stopRequest) abortRef.current?.abort();
  }, [stopping, released]);

  const stop = useCallback(() => {
    if (!busy) {
      if (selectedId) void requestStop(selectedId);
      return;
    }
    const turn = turnRef.current;
    if (turn.stopWanted && stoppingId !== null) return;
    turn.stopWanted = true;
    if (turn.conversationId) turn.stopRequest = requestStop(turn.conversationId);
    else setStoppingId(selectedId ?? '');
  }, [busy, selectedId, stoppingId, requestStop]);

  const pendingApprovals = useMemo(
    () => (conversation?.status === 'awaiting-approval' && !busy
      ? conversation.pendingCalls.filter((call) => call.needsApproval)
      : []),
    [conversation, busy],
  );

  const decide = useCallback((approved: boolean) => {
    if (!selectedId || !conversation) return;
    const approvals = Object.fromEntries(
      conversation.pendingCalls.filter((call) => call.needsApproval).map((call) => [call.id, approved]),
    );
    void runTurn({ conversationId: selectedId, approvals }, null);
  }, [selectedId, conversation, runTurn]);

  // A chave de catálogo não aceita `_`: o nome da ferramenta (`search_records`) vira `search-records`.
  const toolLabel = useCallback((name: string) => {
    const key = name.replace(/_/g, '-');
    const text = t(`tool.${key}`);
    return text === `${TOOL_KEY_PREFIX}${key}` ? name : text;
  }, [t]);

  const labels = useMemo<AssistantMessageLabels>(() => ({
    toolLabel,
    statusLabel: (status: AssistantToolStatus) => t(`tool.status.${status}`),
    interrupted: t('message.interrupted'),
    summaryTitle: t('summary.title'),
  }), [toolLabel, t]);

  const sentNames = useMemo(
    () => new Map(records.flatMap((record) => record.parts.flatMap((part): [string, string][] =>
      (part.type === 'file' ? [[part.uploadId, part.name]] : [])))),
    [records],
  );

  const items = useMemo(
    () => buildAssistantItems({
      records,
      draft,
      status: conversation?.status ?? 'idle',
      pendingCalls: conversation?.pendingCalls ?? [],
      busy,
    }),
    [records, draft, conversation, busy],
  );

  // Acompanha o fim da conversa enquanto ela cresce — a menos que a pessoa tenha subido para ler.
  const follow = useCallback(() => {
    const element = listRef.current;
    if (!element || !stickRef.current || element.clientHeight === 0) return;
    const approval = approvalRef.current;
    // O pedido de aprovação se lê do COMEÇO: parar no fim poria a pessoa no botão, com as alterações acima.
    element.scrollTop = approval
      ? element.scrollTop + approval.getBoundingClientRect().top - element.getBoundingClientRect().top
      : element.scrollHeight;
  }, []);
  useEffect(follow, [follow, items, notices, compacting, pendingApprovals]);

  // O que chegou com o painel escondido não rolou nada, e o teclado do celular encolhe a lista por baixo.
  useEffect(() => {
    const element = listRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(follow);
    observer.observe(element);
    return () => observer.disconnect();
  }, [follow]);

  const onListScroll = useCallback(() => {
    const element = listRef.current;
    // Escondido, o painel não tem altura: o que ele diz da rolagem não é a vontade de ninguém.
    if (!element || element.clientHeight === 0) return;
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_THRESHOLD_PX;
  }, []);

  const lastItem = items[items.length - 1];
  const showThinking = !stopping && (answeringElsewhere || busy && !compacting && !(lastItem?.kind === 'assistant' && lastItem.streaming)
    && !(lastItem?.kind === 'tool' && lastItem.status === 'running'));

  const openRename = useCallback(() => {
    if (conversation) setRenameState({ open: true, value: conversation.title });
  }, [conversation]);
  const changeRename = useCallback((value: string) => setRenameState((current) => ({ ...current, value })), []);
  const cancelRename = useCallback(() => setRenameState({ open: false, value: '' }), []);
  const confirmRename = useCallback(async () => {
    if (!selectedId) return;
    try {
      await uc.rename.execute(tenantId, selectedId, renameState.value);
      setRenameState({ open: false, value: '' });
    } catch (failure) {
      setRenameState({ open: false, value: '' });
      setError(describeFailure(failure));
    }
  }, [selectedId, uc, tenantId, renameState.value, describeFailure]);

  const openDelete = useCallback(() => setDeleteState({ open: true, deleting: false }), []);
  const cancelDelete = useCallback(() => setDeleteState({ open: false, deleting: false }), []);
  const confirmDelete = useCallback(async () => {
    if (!selectedId) return;
    setDeleteState({ open: true, deleting: true });
    try {
      await uc.remove.execute(tenantId, selectedId);
      setSelection(null);
      resetView();
    } catch (failure) {
      setError(describeFailure(failure));
    } finally {
      setDeleteState({ open: false, deleting: false });
    }
  }, [selectedId, uc, tenantId, resetView, describeFailure]);

  const openAISettings = useCallback(() => openTab('tenant-settings:ai'), [openTab]);

  const commands = useMemo<AssistantComposerCommand[]>(
    () => [
      ...ASSISTANT_SLASH_COMMANDS.map((name) => ({ name, description: t(`command.${name}`) })),
      ...skills.map(({ command, description }) => ({ name: command, description, completes: true })),
    ],
    [t, skills],
  );

  const conversationOptions = useMemo<AssistantConversationOption[]>(
    () => conversations.map((one) => ({ id: one.id, title: one.title || t('panel.new'), active: one.id === selectedId })),
    [conversations, selectedId, t],
  );

  return {
    title: conversation?.title || t('panel.new'),
    hasConversation: !!selectedId,
    conversations: conversationOptions,
    historyOpen,
    items,
    labels,
    notices,
    error: error?.text ?? null,
    openAISettings: error?.setup && canManageAI ? openAISettings : null,
    busy,
    answering,
    stopping,
    compacting,
    opening: !!selectedId && messagesState?.id !== selectedId && !busy,
    showThinking,
    readOnly: writeMode === 'off',
    approvals: pendingApprovals.map((call) => ({
      call,
      label: toolLabel(call.name),
      fileName: sentNames.get(String(call.input.uploadId ?? '')) ?? null,
    })),
    approvalForced: writeMode === 'auto' && conversation?.hasFiles === true,
    files,
    viewLabel: openView ? openViewLabel : null,
    dismissView,
    commands,
    // Sem a lista, a barra ainda oferece os comandos da tela; quem insiste no nome vê a falha.
    loadSkills: () => { loadSkills().catch(() => undefined); },
    attachList,
    attachApproval,
    renameOpen: renameState.open,
    renameValue: renameState.value,
    deleteOpen: deleteState.open,
    deleting: deleteState.deleting,
    toggleHistory: () => setHistoryOpen((open) => !open),
    selectConversation,
    newConversation,
    send,
    stop,
    approve: () => decide(true),
    reject: () => decide(false),
    dismissError: () => setError(null),
    onListScroll,
    openRename,
    changeRename,
    confirmRename,
    cancelRename,
    openDelete,
    confirmDelete,
    cancelDelete,
  };
};
