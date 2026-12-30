import type { IConversationChannelRepository, IConversationRepository, QueuedConversationEvent } from '../repositories/IConversationRepository';
import type { IConversationTransport } from '../repositories/IConversationTransport';
import { isSameToken, isValidHubSignature } from '../services/conversations/conversationSignature';

/** O motivo e as linhas, nunca o conteúdo nem quem escreveu. */
export interface DiscardedConversationDelivery {
  tenantId: string;
  channelId: string;
  reason: 'inactive' | 'nothing-to-record' | 'channel-off' | 'unknown-line';
  lines: string[];
}

export interface ReceiveConversationEventsDeps {
  channels: IConversationChannelRepository;
  conversations: Pick<IConversationRepository, 'enqueue'>;
  transport: IConversationTransport;
  /** Alguma extensão ligada reivindica as conversas, e o escritório não está suspenso. */
  isActive: (tenantId: string) => Promise<boolean>;
  /** O provedor recebe 200 pelo que é descartado; sem este registro, ninguém descobre que foi. */
  onDiscard: (discard: DiscardedConversationDelivery) => void;
  now: () => number;
}

export type ReceiveConversationEventsUseCase = {
  /** O texto a devolver, ou `null` quando a senha de validação não é a deste canal. */
  validate: (tenantId: string, channelId: string, token: string, challenge: string) => Promise<string | null>;
  execute: (input: { tenantId: string; channelId: string; signature: string; rawBody: Buffer }) =>
    Promise<{ accepted: false; reason: 'unauthorized' | 'malformed' } | { accepted: true; queued: number }>;
};

/**
 * A porta do provedor. Só guarda e responde: baixar mídia e decidir a conversa aqui atrasariam o 200, e o
 * provedor reentrega o que demora. O canal que não existe e a assinatura errada têm a mesma resposta — uma
 * diferente ensinaria quais canais existem.
 */
export const makeReceiveConversationEventsUseCase = (deps: ReceiveConversationEventsDeps): ReceiveConversationEventsUseCase => ({
  validate: async (tenantId, channelId, token, challenge) => {
    const channel = await deps.channels.get(tenantId, channelId);
    return channel && isSameToken(channel.verifyToken, token) ? challenge : null;
  },
  execute: async ({ tenantId, channelId, signature, rawBody }) => {
    const [channel, secrets] = await Promise.all([deps.channels.get(tenantId, channelId), deps.channels.secrets(tenantId, channelId)]);
    if (!channel || !secrets || !isValidHubSignature(secrets.appSecret, signature, rawBody)) return { accepted: false, reason: 'unauthorized' };
    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { accepted: false, reason: 'malformed' };
    }
    const discard = (reason: DiscardedConversationDelivery['reason'], lines: string[] = []): void =>
      deps.onDiscard({ tenantId, channelId, reason, lines });
    if (!(await deps.isActive(tenantId))) {
      discard('inactive');
      return { accepted: true, queued: 0 };
    }

    // Um aplicativo do provedor tem um endereço só, e pode servir a vários números do MESMO escritório. A
    // linha que não é de canal nenhum daqui é descartada.
    const events = deps.transport.parse(body);
    if (events.length === 0) discard('nothing-to-record');
    const lines = new Set(events.map((event) => event.lineId));
    const known = lines.size === 1 && lines.has(channel.settings.phoneNumberId) ? [channel] : await deps.channels.list(tenantId);
    const byLine = new Map(known.filter((one) => one.settings.enabled).map((one) => [one.settings.phoneNumberId, one.id]));
    const missed = [...lines].filter((line) => !byLine.has(line));
    const off = missed.filter((line) => known.some((one) => one.settings.phoneNumberId === line));
    const unknown = missed.filter((line) => !off.includes(line));
    if (off.length > 0) discard('channel-off', off);
    if (unknown.length > 0) discard('unknown-line', unknown);
    const queued = events.flatMap((event): QueuedConversationEvent[] => {
      const owner = byLine.get(event.lineId);
      return owner ? [{ tenantId, channelId: owner, event }] : [];
    });
    await deps.conversations.enqueue(queued, deps.now());
    return { accepted: true, queued: queued.length };
  },
});
