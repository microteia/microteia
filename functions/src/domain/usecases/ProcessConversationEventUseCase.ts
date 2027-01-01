import type {
  ConversationCodeOutcome,
  IConversationChannelRepository,
  IConversationMediaStore,
  IConversationRepository,
  InboundRecord,
  StoredConversationChannel,
} from '../repositories/IConversationRepository';
import type { ConversationCredential, ConversationEvent, IConversationTransport, InboundConversationMessage } from '../repositories/IConversationTransport';
import type { ConversationPolicy, ConversationThread } from '../schema/conversation/conversation';
import { CONVERSATION_MEDIA_MAX_BYTES } from '../schema/conversation/conversation';
import { conversationChoiceId } from '../services/conversations/conversationRouting';
import { sendAutomaticMessage } from '../services/conversations/automaticMessage';
import { watchCredential } from '../services/conversations/watchCredential';
import type { ConversationIdentityUseCase } from './ConversationIdentityUseCase';

export interface ConversationTexts {
  question: string;
  continueLabel: string;
  newLabel: string;
  /** A resposta a um código de confirmação, igual para quem tem cadastro e para quem não tem. */
  code: Record<ConversationCodeOutcome, string>;
}

export interface ProcessConversationEventDeps {
  channels: IConversationChannelRepository;
  conversations: IConversationRepository;
  transport: IConversationTransport;
  media: IConversationMediaStore;
  identity: Pick<ConversationIdentityUseCase, 'readInbound'>;
  policy: (tenantId: string) => Promise<ConversationPolicy>;
  /** Os textos automáticos, no idioma do escritório. */
  texts: (tenantId: string) => Promise<ConversationTexts>;
  /** Avisa a equipe. Idempotente por `ref`. */
  notifyTeam: (tenantId: string, thread: ConversationThread, ref: string) => Promise<void>;
  warn: (message: string, detail?: unknown) => void;
  now: () => number;
}

/** O aviso de entrega pode chegar antes de a gravação do envio terminar; passado isto, a mensagem não é nossa. */
const UNKNOWN_STATUS_RETRY_MS = 60_000;

export class UnknownConversationMessageError extends Error {}

export type ProcessConversationEventUseCase = {
  /** Lança quando vale tentar de novo. `lastAttempt`: não haverá outra, e o que faltar é dado por perdido. */
  execute: (input: { tenantId: string; channelId: string; event: ConversationEvent; receivedAt: number; lastAttempt: boolean }) => Promise<void>;
};

/**
 * Uma mensagem, ou um aviso de entrega, do começo ao fim. Tudo se repete sem efeito dobrado: a gravação tem
 * a marca, o aviso à equipe tem chave, a mensagem automática tem id fixo — porque o gatilho é reentregue
 * inteiro quando só o download da mídia falhou.
 */
export const makeProcessConversationEventUseCase = (deps: ProcessConversationEventDeps): ProcessConversationEventUseCase => {
  const sendAutomatic = (
    channel: StoredConversationChannel, credential: ConversationCredential, record: InboundRecord,
    id: string, text: string, buttons?: { id: string; label: string }[],
  ): Promise<void> => sendAutomaticMessage(
    deps, channel, credential, { threadId: record.thread.id, address: record.contact.address }, { id, text, ...(buttons ? { buttons } : {}) },
  );

  const storeMedia = async (
    channel: StoredConversationChannel, credential: ConversationCredential | null, record: InboundRecord,
    source: NonNullable<InboundConversationMessage['media']>, lastAttempt: boolean,
  ): Promise<void> => {
    const pending = record.message.media;
    if (pending?.state !== 'pending') return;
    try {
      if (!credential) throw new Error('channel without credential');
      const file = await watchCredential(deps, channel, credential, () => (
        deps.transport.download(credential, source.externalId, CONVERSATION_MEDIA_MAX_BYTES)
      ));
      if (file.state !== 'stored') {
        await deps.conversations.setMedia(channel.tenantId, record.ref, { ...pending, state: file.state });
        return;
      }
      const saved = await deps.media.save(channel.tenantId, record.thread.id, record.message.id, {
        data: file.data, contentType: file.contentType || source.contentType, name: source.name,
      });
      await deps.conversations.setMedia(channel.tenantId, record.ref, { ...pending, ...saved, size: file.data.length, state: 'stored' });
    } catch (error) {
      if (!lastAttempt) throw error;
      deps.warn(`[conversations] Arquivo da mensagem ${record.ref} dado por perdido:`, error);
      await deps.conversations.setMedia(channel.tenantId, record.ref, { ...pending, state: 'unavailable' });
    }
  };

  const processMessage = async (
    channel: StoredConversationChannel, received: InboundConversationMessage, lastAttempt: boolean,
  ): Promise<void> => {
    const { tenantId } = channel;
    const policy = await deps.policy(tenantId);
    // Antes de gravar: o código não fica no histórico, nem chega a quem lê a conversa.
    const { event, outcome } = await deps.identity.readInbound(tenantId, channel.id, received);
    const record = await deps.conversations.recordInbound(tenantId, channel, event, {
      now: deps.now(), continueWithinMs: policy.continueWithinMs,
    });
    if (!record) return;
    if (record.outcome === 'created') await deps.channels.touchReceived(tenantId, channel.id, deps.now());

    const { thread, contact, ref } = record;
    if (thread.unreadSinceRef === ref) await deps.notifyTeam(tenantId, thread, ref);

    const secrets = await deps.channels.secrets(tenantId, channel.id);
    const credential = secrets?.accessToken ? { lineId: channel.settings.phoneNumberId, accessToken: secrets.accessToken } : null;
    if (credential && contact.firstRef === ref && policy.firstContactNotice) {
      await sendAutomatic(channel, credential, record, `notice-${contact.id}`, policy.firstContactNotice);
    }
    if (credential && thread.firstRef === ref && thread.continuationOf) {
      const texts = await deps.texts(tenantId);
      await sendAutomatic(channel, credential, record, `question-${thread.id}`, texts.question, [
        { id: conversationChoiceId({ action: 'continue', threadId: thread.id }), label: texts.continueLabel },
        { id: conversationChoiceId({ action: 'new', threadId: thread.id }), label: texts.newLabel },
      ]);
    }
    if (credential && outcome) {
      await sendAutomatic(channel, credential, record, `code-${ref}`, (await deps.texts(tenantId)).code[outcome]);
    }
    if (event.media) await storeMedia(channel, credential, record, event.media, lastAttempt);
  };

  return {
    execute: async ({ tenantId, channelId, event, receivedAt, lastAttempt }) => {
      if (event.kind === 'status') {
        const outcome = await deps.conversations.applyStatus(tenantId, channelId, event.externalId, event.status, event.error);
        if (outcome === 'unknown' && !lastAttempt && deps.now() - receivedAt < UNKNOWN_STATUS_RETRY_MS) {
          throw new UnknownConversationMessageError(`status "${event.status}" for a message not recorded yet`);
        }
        return;
      }
      const channel = await deps.channels.get(tenantId, channelId);
      if (channel) await processMessage(channel, event, lastAttempt);
    },
  };
};
