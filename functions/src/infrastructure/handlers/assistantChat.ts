import { onCall, HttpsError } from 'firebase-functions/v2/https';
import type { AICredentials } from '../../domain/entities/AICredentials';
import type { ChatTool, IAIChatProviderService } from '../../domain/repositories/IAIChatProviderService';
import type { AssistantConversation } from '../../domain/repositories/IAssistantConversationRepository';
import type {
  AssistantConversationStatus,
  AssistantMessageRecord,
  AssistantPendingCall,
  AssistantStreamChunk,
  AssistantTurnRequest,
  AssistantTurnResult,
} from '../../domain/schema/assistant/assistantConversation';
import {
  ASSISTANT_COMPACT_RATIO,
  ASSISTANT_CONTEXT_TOKENS_SETTING,
  ASSISTANT_MAX_STEPS,
  ASSISTANT_MESSAGE_LOAD_LIMIT,
  ASSISTANT_MESSAGE_MAX_CHARS,
  ASSISTANT_USE_PERMISSION,
  ASSISTANT_WRITE_MODE_SETTING,
  assistantContextTokens,
  assistantTitleFrom,
  assistantWriteMode,
  conversationWriteMode,
  readAssistantView,
} from '../../domain/schema/assistant/assistantConversation';
import type { AssistantFilePart } from '../../domain/schema/assistant/assistantFile';
import { ASSISTANT_FILES_PER_QUESTION, readAssistantFiles } from '../../domain/schema/assistant/assistantFile';
import { ASSISTANT_CHAT_FUNCTION } from '../../domain/schema/assistant/assistantBackend';
import type { AgentToolDefinition } from '../../domain/schema/agent/agentOps';
import { agentToolByName } from '../../domain/schema/agent/agentOps';
import { assistantTools, toolNeedsApproval, withWorkingContainer } from '../../domain/services/assistantTools';
import { ASSISTANT_INTERRUPTED_NOTICE, runAssistantTurn, summarizeConversation } from '../../domain/services/assistantTurn';
import { toModelHistory } from '../../domain/services/assistantHistory';
import { fileNote, filesOf, prepareFiles, toleratingRefusedFiles } from '../../domain/services/assistantFiles';
import { assistantSystemPrompt } from '../../domain/services/assistantPrompt';
import { ChatProviderError, isRequestRefusal } from '../../data/services/chat/chatHttp';
import { getDI } from '../di/container';
import { requirePermission } from './shared/requirePermission';
import { assistantSession, assistantSkills } from '../agent/assistantSession';
import { runAgentOperation } from '../agent/runAgentOperation';
import { agentCatalog } from '../agent/agentMessages';
import { agentLocale } from '../agent/agentLocale';
import { tenantTimeZone } from '../settings/tenantTimeZone';
import { assistantContainer } from '../agent/assistantContainer';
import { assistantView } from '../agent/assistantView';
import { FirestoreWorkflowRecordFetcher } from '../../data/services/FirestoreWorkflowRecordFetcher';
import { getDb } from '../firebase/initFirebase';

const REGION = 'southamerica-east1';

const asChatTool = (tool: AgentToolDefinition): ChatTool => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.inputSchema,
});

const parseRequest = (data: unknown): AssistantTurnRequest => {
  const raw = (data ?? {}) as Record<string, unknown>;
  const tenantId = typeof raw.tenantId === 'string' ? raw.tenantId.trim() : '';
  const conversationId = typeof raw.conversationId === 'string' && raw.conversationId.trim() ? raw.conversationId.trim() : undefined;
  const message = typeof raw.message === 'string' && raw.message.trim() ? raw.message.trim() : undefined;
  const command = raw.command === 'compact' ? 'compact' : undefined;
  const approvals = raw.approvals && typeof raw.approvals === 'object' && !Array.isArray(raw.approvals)
    ? Object.fromEntries(Object.entries(raw.approvals as Record<string, unknown>).map(([id, value]) => [id, value === true]))
    : undefined;

  const files = readAssistantFiles(raw.files);
  if (files === null) {
    throw new HttpsError('invalid-argument', '@core.assistant/error.files-invalid', { max: String(ASSISTANT_FILES_PER_QUESTION) });
  }
  const asks = message !== undefined || files.length > 0;
  if (!tenantId || (!asks && !approvals && !command)) {
    throw new HttpsError('invalid-argument', '@core.assistant/error.invalid-request');
  }
  if (message && message.length > ASSISTANT_MESSAGE_MAX_CHARS) {
    throw new HttpsError('invalid-argument', '@core.assistant/error.message-too-long', { max: String(ASSISTANT_MESSAGE_MAX_CHARS) });
  }
  if (!conversationId && !asks) throw new HttpsError('invalid-argument', '@core.assistant/error.invalid-request');
  const container = typeof raw.container === 'string' && raw.container.trim() ? raw.container.trim() : undefined;
  const view = asks ? readAssistantView(raw.view) : undefined;
  return {
    tenantId,
    conversationId,
    message,
    approvals,
    command,
    ...(container ? { container } : {}),
    ...(view ? { view } : {}),
    ...(files.length > 0 ? { files } : {}),
  };
};

/**
 * A credencial padrão já lança a REFERÊNCIA certa quando falta conexão ou chave
 * (`@core.automation/ai.no-default-connection`); ela segue como está para a tela.
 */
const resolveChat = async (tenantId: string): Promise<{ credentials: AICredentials; provider: IAIChatProviderService }> => {
  let credentials: AICredentials;
  try {
    credentials = await getDI().getAIConnectionRepository().getDefaultCredentials(tenantId);
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : '';
    throw new HttpsError('failed-precondition', message.startsWith('@') ? message : '@core.automation/ai.no-default-connection');
  }
  const provider = getDI().getAIChatProvider(credentials.provider);
  if (!provider) {
    throw new HttpsError('failed-precondition', '@core.assistant/error.provider-unsupported', { provider: credentials.provider });
  }
  return { credentials, provider };
};

/** Os arquivos da pergunta, conferidos na pasta da própria pessoa: o id de outra responde como o que não existe. */
const sentFiles = async (tenantId: string, uid: string, ids: readonly string[]): Promise<AssistantFilePart[]> =>
  Promise.all(ids.map(async (id) => {
    const upload = await getDI().getAssistantUploadStore().find(tenantId, uid, id);
    if (!upload) throw new HttpsError('failed-precondition', '@core.assistant/error.file-gone');
    return { type: 'file' as const, ...upload };
  }));

const takeConversation = async (
  request: AssistantTurnRequest,
  files: readonly AssistantFilePart[],
  ownerId: string,
  now: number,
): Promise<AssistantConversation> => {
  const repository = getDI().getAssistantConversationRepository();
  if (!request.conversationId) {
    return repository.create(request.tenantId, ownerId, assistantTitleFrom(request.message ?? files[0]?.name ?? ''), now);
  }
  const lease = await repository.acquire(request.tenantId, request.conversationId, ownerId, now);
  if (lease.ok) return lease.conversation;
  throw lease.reason === 'busy'
    ? new HttpsError('failed-precondition', '@core.assistant/error.busy')
    : new HttpsError('not-found', '@core.assistant/error.not-found');
};

/**
 * A conversa com o assistente — uma pergunta por chamada, respondida em streaming.
 *
 * As ferramentas são as do acesso de agente, chamadas DENTRO do processo com as permissões da pessoa
 * logada: não há token de agente, nem ida por HTTP ao `agentMcp`. A autorização é a mesma
 * (`runAgentOperation` cobra cada operação contra o conjunto concedido), e a sessão vem do login do
 * Firebase, com o segundo fator cobrado por `requirePermission`.
 *
 * O texto vai por `sendChunk` enquanto chega; o que fica vai para o Firestore nas fronteiras —
 * mensagem concluída, resultado de ferramenta. A tela que recarrega no meio encontra tudo o que já
 * terminou, e a que interrompe deixa gravado o parcial.
 *
 * Sair do app ou fechar a aba NÃO para a resposta (#161): no celular a pessoa sai o tempo todo, e volta
 * para buscá-la. Só o pedido de parar para — por isso o `response.signal` não é usado.
 */
export const assistantChat = onCall(
  // 1 GiB pelos arquivos (#162): até 14 MB deles vão ao provedor em base64, no corpo e no texto do corpo ao mesmo
  // tempo, e a instância atende mais de uma conversa.
  { region: REGION, cors: true, timeoutSeconds: 540, memory: '1GiB' },
  async (request, response): Promise<AssistantTurnResult> => {
    if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    const input = parseRequest(request.data);
    const { tenantId } = input;
    const uid = request.auth.uid;

    const permissions = await requirePermission(tenantId, request.auth, ASSISTANT_USE_PERMISSION);
    if (!(await getDI().getInstalledExtensionCache().claimsFunction(tenantId, ASSISTANT_CHAT_FUNCTION))) {
      throw new HttpsError('failed-precondition', '@core.assistant/error.not-enabled');
    }
    const { credentials, provider } = await resolveChat(tenantId);
    const settings = await getDI().getTenantSettingsRepository().getTenantValues(tenantId);
    const contextTokens = assistantContextTokens(settings[ASSISTANT_CONTEXT_TOKENS_SETTING]);

    const repository = getDI().getAssistantConversationRepository();
    const userFiles = await sentFiles(tenantId, uid, input.files ?? []);
    const conversation = await takeConversation(input, userFiles, uid, Date.now());
    const hasFiles = conversation.hasFiles === true || userFiles.length > 0;
    const writeMode = conversationWriteMode(assistantWriteMode(settings[ASSISTANT_WRITE_MODE_SETTING]), hasFiles);
    const stopping = new AbortController();
    const { signal } = stopping;
    const stopListening = repository.onStopRequested(tenantId, conversation.id, () => stopping.abort());
    const emit = (chunk: AssistantStreamChunk): void => {
      // Quem fechou a aba não recebe mais nada; a gravação segue, e é ela que conta.
      response?.sendChunk(chunk).catch(() => undefined);
    };
    emit({ t: 'start', conversationId: conversation.id });

    let messageCount = conversation.messageCount;
    let contextStart = conversation.contextStart;
    let lastInputTokens = conversation.lastInputTokens;
    // Até o laço começar, uma falha devolve a conversa como estava — inclusive as chamadas que
    // esperavam aprovação. Depois que ele começa, elas já foram decididas e não podem rodar de novo.
    let status: AssistantConversationStatus = conversation.status === 'awaiting-approval' ? 'awaiting-approval' : 'idle';
    let pendingCalls: AssistantPendingCall[] = conversation.pendingCalls;
    const append = async (message: Omit<AssistantMessageRecord, 'seq' | 'createdAt'>): Promise<number> => {
      const seq = messageCount;
      messageCount += 1;
      await repository.appendMessage(tenantId, conversation.id, { ...message, seq, createdAt: Date.now() });
      return seq;
    };
    const chat = toleratingRefusedFiles(
      (chatRequest, chatSignal) => provider.stream(credentials, chatRequest, chatSignal),
      {
        isRefusal: isRequestRefusal,
        onRefused: (failure) => {
          console.warn(`[assistantChat] ${credentials.provider}/${credentials.model} recusou um arquivo:`, failure);
          // Numa pergunta seguinte a pessoa já sabe; o arquivo continua na conversa, e o aviso se repetiria.
          if (userFiles.length > 0 && failure instanceof ChatProviderError) {
            emit({ t: 'notice', message: '@core.assistant/notice.file-refused', params: { detail: failure.detail } });
          }
        },
      },
    );

    try {
      const asks = input.message !== undefined || userFiles.length > 0;
      // Antes de tudo: a pergunta que morre no meio ainda deixa a conversa marcada, e a exclusão acha os arquivos.
      if (hasFiles && !conversation.hasFiles) await repository.update(tenantId, conversation.id, { hasFiles: true });
      let records = await repository.loadMessages(tenantId, conversation.id, contextStart, ASSISTANT_MESSAGE_LOAD_LIMIT);

      const overBudget = lastInputTokens >= contextTokens * ASSISTANT_COMPACT_RATIO;
      if (input.command === 'compact' || (asks && overBudget)) {
        const history = toModelHistory(records);
        if (history.length === 0 && input.command === 'compact') {
          throw new HttpsError('failed-precondition', '@core.assistant/error.nothing-to-compact');
        }
        emit({ t: 'compacting' });
        // Parado no meio, o resumo não vale: ele tomaria o lugar da conversa inteira com a metade dela.
        const summary = await summarizeConversation(chat, history, signal).catch((failure: unknown) => {
          if (signal.aborted) return '';
          throw failure;
        });
        if (summary && !signal.aborted) {
          const seq = await append({ role: 'user', kind: 'summary', parts: [{ type: 'text', text: summary }] });
          emit({ t: 'saved', seq });
          emit({ t: 'notice', message: '@core.assistant/notice.compacted' });
          contextStart = seq;
          lastInputTokens = 0;
          records = [{ seq, role: 'user', kind: 'summary', parts: [{ type: 'text', text: summary }], createdAt: Date.now() }];
        }
      }

      if (!asks && !input.approvals) {
        if (signal.aborted) emit({ t: 'notice', message: ASSISTANT_INTERRUPTED_NOTICE });
        return { conversationId: conversation.id, status };
      }
      if (input.approvals && !asks && pendingCalls.length === 0) {
        throw new HttpsError('failed-precondition', '@core.assistant/error.nothing-pending');
      }

      const session = assistantSession(tenantId, uid, permissions);
      const [skills, bundles, locale, timeZone, tenant] = await Promise.all([
        // Não saber quais skills existem não pode deixar a pessoa sem resposta.
        assistantSkills(session).catch((failure: unknown) => {
          console.error('[assistantChat] Falha ao ler as skills:', failure);
          return [];
        }),
        getDI().getInstalledExtensionCache().messageBundles(tenantId),
        agentLocale(tenantId, uid),
        tenantTimeZone(tenantId, uid),
        getDI().getTenantRepository().getById(tenantId),
      ]);
      const catalog = agentCatalog(bundles, locale);
      // A escolha da barra do topo (#111) é o escopo PADRÃO do turno, nunca um teto: a sessão continua
      // sem container, e a chamada que diz outro — ou `""` — é atendida como a pessoa pediu.
      const reading = {
        tenantId,
        person: { uid, permissions },
        schema: await getDI().getScreenDefinitionCache().getSchemaContext(tenantId),
        fetcher: new FirestoreWorkflowRecordFetcher(getDb()),
        catalog,
      };
      const [workingContainer, userContext] = await Promise.all([
        assistantContainer({ ...reading, container: input.container }),
        assistantView({ ...reading, view: input.view }),
      ]);
      const token = request.auth.token as Record<string, unknown>;
      const userName = typeof token.name === 'string' && token.name ? token.name : typeof token.email === 'string' ? token.email : uid;

      const uploads = getDI().getAssistantUploadStore();
      const prepared = await prepareFiles([...filesOf(records), ...userFiles], {
        read: (uploadId) => uploads.read(tenantId, uid, uploadId),
        pdf: getDI().getPdfTextExtractor(),
        fileTypes: provider.fileTypes ?? [],
      });
      const unreadable = userFiles.filter((file) => prepared.get(file.uploadId)?.state === 'unreadable').map((file) => file.name);
      if (unreadable.length > 0) {
        emit({ t: 'notice', message: '@core.assistant/notice.file-unreadable', params: { names: unreadable.join(', ') } });
      }
      const fileParts = (file: AssistantFilePart) =>
        prepared.get(file.uploadId)?.parts ?? [{ type: 'text' as const, text: fileNote(file) }];

      const resume = pendingCalls.length > 0 ? { pending: pendingCalls, approvals: input.approvals ?? {} } : undefined;
      status = 'idle';
      pendingCalls = [];
      const outcome = await runAssistantTurn(
        {
          chat,
          system: assistantSystemPrompt({
            officeName: tenant?.name ?? tenantId,
            userName,
            locale,
            timeZone,
            now: new Date(),
            writeMode,
            workingContainer,
            skills,
          }),
          tools: assistantTools(permissions, writeMode, { hasSkills: skills.length > 0 }).map(asChatTool),
          needsApproval: (name) => toolNeedsApproval(agentToolByName(name), writeMode),
          prepareInput: (name, toolInput) => withWorkingContainer(agentToolByName(name), toolInput, workingContainer?.id ?? null),
          runTool: async (name, toolInput) => {
            try {
              const result = await runAgentOperation(name, toolInput, session, catalog, async (uploadId) => {
                const upload = await uploads.find(tenantId, uid, uploadId);
                const data = upload && await uploads.read(tenantId, uid, uploadId);
                return data ? { ...upload, data } : null;
              });
              return { content: JSON.stringify(result.ok ? result.value : result.error), isError: !result.ok };
            } catch (failure) {
              console.error(`[assistantChat] Ferramenta ${name} falhou:`, failure);
              return { content: JSON.stringify({ error: 'tool-failed' }), isError: true };
            }
          },
          fileParts,
          append: (message) => append(message),
          emit,
          signal,
          maxSteps: ASSISTANT_MAX_STEPS,
        },
        {
          history: toModelHistory(records, fileParts),
          userText: input.message,
          userContext,
          userFiles,
          // Uma pergunta nova com chamadas esperando conta como recusa delas: a pessoa seguiu adiante.
          resume,
        },
      );
      status = outcome.status;
      pendingCalls = outcome.pendingCalls;
      if (outcome.lastInputTokens !== null) lastInputTokens = outcome.lastInputTokens;
      return { conversationId: conversation.id, status };
    } catch (failure) {
      if (failure instanceof ChatProviderError) {
        throw new HttpsError('unavailable', '@core.assistant/error.provider', { detail: failure.detail });
      }
      throw failure;
    } finally {
      stopListening();
      await repository.update(tenantId, conversation.id, {
        status,
        leaseUntil: null,
        pendingCalls,
        contextStart,
        lastInputTokens,
        messageCount,
        updatedAt: Date.now(),
      });
    }
  },
);
