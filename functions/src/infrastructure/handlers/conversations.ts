import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { grants } from '../../domain/schema/access';
import type {
  ConversationAgent,
  ConversationChannelSettings,
  ConversationChannelTestResult,
  ConversationChannelView,
  ConversationRequest,
} from '../../domain/schema/conversation/conversation';
import {
  CONVERSATION_EVENTS_COLLECTION,
  CONVERSATION_NOTE_MAX_LENGTH,
  CONVERSATION_MAX_TAGS,
  CONVERSATION_TEXT_MAX_LENGTH,
  CONVERSATION_TRANSPORTS,
  PERMISSION_CONVERSATIONS_MANAGE,
  PERMISSION_CONVERSATIONS_REPLY,
  isConversationRequestId,
} from '../../domain/schema/conversation/conversation';
import { CONVERSATION_MANAGE_FUNCTION } from '../../domain/schema/conversation/conversationBackend';
import type { ConversationEvent } from '../../domain/repositories/IConversationTransport';
import type { DeskActor } from '../../domain/usecases/ConversationDeskUseCase';
import { ConversationRefused } from '../../domain/usecases/ConversationDeskUseCase';
import { ConversationChannelRefused } from '../../domain/usecases/ManageConversationChannelsUseCase';
import { getDI } from '../di/container';
import { isOrganizationSuspended } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';
import { requirePermission } from './shared/requirePermission';
import { RETRIED_EVENT_OPTIONS, runRetriedEvent } from './shared/retriedEvent';

const REGION = 'southamerica-east1';
/** A Meta manda até 3 MB por entrega. */
const WEBHOOK_MAX_BYTES = 4 * 1024 * 1024;
const SWEEP_BUDGET_MS = 420_000;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const isDocumentId = (value: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(value);

/** `POST …/conversationWebhook/<tenantId>/<channelId>`: o endereço que a pessoa cola no painel do provedor. */
export const conversationWebhook = onRequest(
  { region: REGION, cors: false },
  async (request, response): Promise<void> => {
    const [tenantId = '', channelId = ''] = request.path.split('/').filter((part) => part !== '');
    const useCase = getDI().getReceiveConversationEventsUseCase();
    if (!isDocumentId(tenantId) || !isDocumentId(channelId)) {
      response.status(403).json({ error: 'forbidden' });
      return;
    }
    if (request.method === 'GET') {
      const challenge = text(request.query['hub.challenge']);
      const answer = request.query['hub.mode'] === 'subscribe' && /^[\w-]{1,200}$/.test(challenge)
        ? await useCase.validate(tenantId, channelId, text(request.query['hub.verify_token']), challenge)
        : null;
      if (answer === null) response.status(403).json({ error: 'forbidden' });
      else response.status(200).type('text/plain').send(answer);
      return;
    }
    if (request.method !== 'POST') {
      response.status(405).json({ error: 'method not allowed' });
      return;
    }
    const rawBody = request.rawBody ?? Buffer.alloc(0);
    if (rawBody.length > WEBHOOK_MAX_BYTES) {
      response.status(413).json({ error: 'body too large' });
      return;
    }
    try {
      const outcome = await useCase.execute({ tenantId, channelId, signature: text(request.headers['x-hub-signature-256']), rawBody });
      if (outcome.accepted) response.status(200).json({ queued: outcome.queued });
      else response.status(outcome.reason === 'malformed' ? 400 : 403).json({ error: outcome.reason === 'malformed' ? 'malformed' : 'forbidden' });
    } catch (error) {
      // O 500 é o pedido de reentrega: o provedor guarda a mensagem e tenta de novo por dias.
      console.error('[conversations] Falha ao receber a entrega do provedor:', error);
      response.status(500).json({ error: 'internal' });
    }
  },
);

/** Cada mensagem recebida, uma por vez: é aqui que ela entra na conversa certa e a equipe é avisada. */
export const onConversationEvent = onDocumentCreated(
  // 512 MiB pelo arquivo de até 20 MB, que passa inteiro pela memória.
  { document: `tenants/{tenantId}/${CONVERSATION_EVENTS_COLLECTION}/{eventId}`, ...RETRIED_EVENT_OPTIONS, memory: '512MiB', timeoutSeconds: 180 },
  async (event) => {
    const { tenantId, eventId } = event.params;
    const queued = event.data?.data() as { channelId: string; event: ConversationEvent; receivedAt: number } | undefined;
    if (!queued) return;
    const di = getDI();
    const run = async (lastAttempt: boolean): Promise<void> => {
      if (!(await isOrganizationSuspended(tenantId)) && await di.isConversationInboxOn(tenantId)) {
        await di.getProcessConversationEventUseCase().execute({ tenantId, ...queued, lastAttempt });
      }
      await di.getConversationRepository().dequeue(tenantId, eventId);
    };
    await runRetriedEvent('conversations', `${tenantId}/${eventId}`, event.time, () => run(false), {
      onGiveUp: () => run(true).catch((error: unknown) => {
        console.error(`[conversations] Evento ${eventId} do escritório ${tenantId} não processado; fica na fila:`, error);
      }),
    });
  },
);

export const sweepConversations = onSchedule(
  { schedule: 'every 60 minutes', region: REGION, timeoutSeconds: 540, ...EVENT_TRIGGER_CPU },
  async () => {
    const swept = await getDI().getSweepConversationsUseCase().execute(SWEEP_BUDGET_MS);
    if (swept.threads + swept.events > 0) console.info('[conversations] Retenção:', swept);
  },
);

const invalid = (): HttpsError => new HttpsError('invalid-argument', '@core.conversations/error.invalid');

const settingsOf = (raw: unknown): ConversationChannelSettings => {
  const value = (raw ?? {}) as Record<string, unknown>;
  const transport = CONVERSATION_TRANSPORTS.find((one) => one === value.transport);
  if (!transport) throw invalid();
  return {
    name: text(value.name).trim().slice(0, 100),
    transport,
    phoneNumberId: text(value.phoneNumberId).trim(),
    accountId: text(value.accountId).trim(),
    enabled: value.enabled !== false,
  };
};

const threadIdOf = (value: unknown): string => {
  if (!isDocumentId(text(value))) throw invalid();
  return text(value);
};

const tagIdsOf = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > CONVERSATION_MAX_TAGS || !value.every((id) => isDocumentId(text(id)))) throw invalid();
  return value as string[];
};

const bodyOf = (requestId: unknown, value: unknown, max: number): { requestId: string; text: string } => {
  const body = text(value).trim();
  if (!isConversationRequestId(requestId) || !body || body.length > max) throw invalid();
  return { requestId, text: body };
};

const refusalOf = (error: unknown): unknown => {
  if (error instanceof ConversationRefused) {
    return new HttpsError('failed-precondition', `@core.conversations/refused.${error.reason}`, { name: error.assigneeName });
  }
  return error instanceof ConversationChannelRefused ? new HttpsError('failed-precondition', error.message) : error;
};

type ManageConversationsResult =
  | { channels: ConversationChannelView[] }
  | { agents: ConversationAgent[] }
  | { id: string }
  | ConversationChannelTestResult
  | { sent: boolean }
  | { threads: number }
  | { done: true };

/** Tudo o que a tela muda. As conversas são LIDAS direto do Firestore, sob as regras; nada é gravado por lá. */
export const manageConversations = onCall(
  { region: REGION, cors: true },
  async (request): Promise<ManageConversationsResult> => {
    if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    const input = (request.data ?? {}) as ConversationRequest;
    const tenantId = text(input.tenantId);
    if (!isDocumentId(tenantId)) throw invalid();
    const isManagement = ['channels', 'saveChannel', 'testChannel', 'removeChannel', 'erase'].includes(input.op);
    const permissions = await requirePermission(
      tenantId, request.auth, isManagement ? PERMISSION_CONVERSATIONS_MANAGE : PERMISSION_CONVERSATIONS_REPLY,
    );
    const di = getDI();
    if (!(await di.getInstalledExtensionCache().claimsFunction(tenantId, CONVERSATION_MANAGE_FUNCTION))) {
      throw new HttpsError('failed-precondition', '@core.conversations/error.not-enabled');
    }
    const channels = di.getManageConversationChannelsUseCase();
    const desk = di.getConversationDeskUseCase();
    const { uid } = request.auth;
    const actorOf = async (): Promise<DeskActor> => ({
      id: uid, name: await di.conversationMemberName(tenantId, uid), canManage: grants(permissions, PERMISSION_CONVERSATIONS_MANAGE),
    });

    try {
      switch (input.op) {
        case 'channels':
          return { channels: await channels.list(tenantId) };
        case 'saveChannel':
          return await channels.save(tenantId, uid, {
            id: input.id ? threadIdOf(input.id) : null,
            settings: settingsOf(input.settings),
            accessToken: text(input.accessToken).trim() || null,
            appSecret: text(input.appSecret).trim() || null,
          });
        case 'testChannel':
          return await channels.test(tenantId, threadIdOf(input.id));
        case 'removeChannel':
          await channels.remove(tenantId, uid, threadIdOf(input.id));
          return { done: true };
        case 'agents':
          return { agents: await di.conversationAgents(tenantId) };
        case 'transfer': {
          const member = (await di.conversationAgents(tenantId)).find((agent) => agent.id === input.memberId);
          if (!member) throw new HttpsError('failed-precondition', '@core.conversations/error.member-cannot-reply');
          await desk.transfer(tenantId, threadIdOf(input.threadId), await actorOf(), member);
          return { done: true };
        }
        case 'setTags':
          await desk.setTags(tenantId, threadIdOf(input.threadId), tagIdsOf(input.tagIds));
          return { done: true };
        case 'reply': {
          const body = bodyOf(input.requestId, input.text, CONVERSATION_TEXT_MAX_LENGTH);
          return await desk.reply(tenantId, threadIdOf(input.threadId), await actorOf(), body.requestId, body.text);
        }
        case 'note': {
          const body = bodyOf(input.requestId, input.text, CONVERSATION_NOTE_MAX_LENGTH);
          await desk.note(tenantId, threadIdOf(input.threadId), await actorOf(), body.requestId, body.text);
          return { done: true };
        }
        case 'erase':
          return await desk.erase(tenantId, threadIdOf(input.threadId), await actorOf());
        case 'claim':
        case 'release':
        case 'close':
        case 'reopen':
        case 'markRead':
          await desk[input.op](tenantId, threadIdOf(input.threadId), await actorOf());
          return { done: true };
        default:
          throw invalid();
      }
    } catch (error) {
      throw refusalOf(error);
    }
  },
);
