import type { IConversationChannelRepository, StoredConversationChannel } from '../repositories/IConversationRepository';
import type { IConversationTransport } from '../repositories/IConversationTransport';
import type { ConversationChannelSettings, ConversationChannelView } from '../schema/conversation/conversation';
import { conversationChannelIssue } from '../schema/conversation/conversation';

/** A referência da frase que diz por que o canal não foi gravado. */
export class ConversationChannelRefused extends Error {}

export interface ManageConversationChannelsDeps {
  channels: IConversationChannelRepository;
  transport: Pick<IConversationTransport, 'verify'>;
  webhookUrl: (tenantId: string, channelId: string) => string | null;
  audit: (tenantId: string, actorId: string, action: 'saved' | 'removed', channel: { id: string; name: string }) => Promise<void>;
  now: () => number;
}

export type ManageConversationChannelsUseCase = {
  list: (tenantId: string) => Promise<ConversationChannelView[]>;
  save: (tenantId: string, actorId: string, input: {
    id: string | null; settings: ConversationChannelSettings; accessToken: string | null; appSecret: string | null;
  }) => Promise<{ id: string }>;
  test: (tenantId: string, id: string) => Promise<{ ok: boolean; displayPhone: string | null; error: string | null }>;
  remove: (tenantId: string, actorId: string, id: string) => Promise<void>;
};

export const makeManageConversationChannelsUseCase = (deps: ManageConversationChannelsDeps): ManageConversationChannelsUseCase => {
  const existing = async (tenantId: string, id: string): Promise<StoredConversationChannel> => {
    const channel = await deps.channels.get(tenantId, id);
    if (!channel) throw new ConversationChannelRefused('@core.conversations/channel.error.not-found');
    return channel;
  };
  return {
    list: async (tenantId) => (await deps.channels.list(tenantId))
      .sort((left, right) => left.settings.name.localeCompare(right.settings.name))
      .map(({ id, settings, displayPhone, hasAccessToken, hasAppSecret, verifyToken, lastReceivedAt }) => ({
        ...settings, id, displayPhone, hasAccessToken, hasAppSecret, verifyToken, lastReceivedAt, webhookUrl: deps.webhookUrl(tenantId, id),
      })),
    save: async (tenantId, actorId, { id, settings, accessToken, appSecret }) => {
      const issue = conversationChannelIssue(settings);
      if (issue) throw new ConversationChannelRefused(issue);
      if (id) await existing(tenantId, id);
      else if (!accessToken || !appSecret) throw new ConversationChannelRefused('@core.conversations/channel.issue.credentials');
      // Dois canais com a mesma linha disputariam a mesma mensagem.
      const others = (await deps.channels.list(tenantId)).filter((one) => one.id !== id);
      if (others.some((one) => one.settings.phoneNumberId === settings.phoneNumberId)) {
        throw new ConversationChannelRefused('@core.conversations/channel.error.duplicate-number');
      }
      const saved = await deps.channels.save({ tenantId, id, settings, accessToken, appSecret, actorId, now: deps.now() });
      await deps.audit(tenantId, actorId, 'saved', { id: saved, name: settings.name });
      return { id: saved };
    },
    test: async (tenantId, id) => {
      const channel = await existing(tenantId, id);
      const secrets = await deps.channels.secrets(tenantId, id);
      if (!secrets?.accessToken) throw new ConversationChannelRefused('@core.conversations/channel.issue.credentials');
      try {
        const { displayPhone } = await deps.transport.verify({ lineId: channel.settings.phoneNumberId, accessToken: secrets.accessToken });
        await deps.channels.setDisplayPhone(tenantId, id, displayPhone);
        return { ok: true, displayPhone, error: null };
      } catch (error) {
        return { ok: false, displayPhone: null, error: error instanceof Error ? error.message : String(error) };
      }
    },
    remove: async (tenantId, actorId, id) => {
      const channel = await existing(tenantId, id);
      await deps.channels.remove(tenantId, id);
      await deps.audit(tenantId, actorId, 'removed', { id, name: channel.settings.name });
    },
  };
};
