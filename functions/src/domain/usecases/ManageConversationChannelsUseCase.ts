import type { IConversationChannelRepository, StoredConversationChannel } from '../repositories/IConversationRepository';
import type { IConversationTransport } from '../repositories/IConversationTransport';
import type { ConversationChannelSettings, ConversationChannelTestResult, ConversationChannelView } from '../schema/conversation/conversation';
import { conversationChannelIssue } from '../schema/conversation/conversation';
import { watchCredential } from '../services/conversations/watchCredential';

/** A referência da frase que diz por que o canal não foi gravado. */
export class ConversationChannelRefused extends Error {}

export interface ManageConversationChannelsDeps {
  channels: IConversationChannelRepository;
  transport: Pick<IConversationTransport, 'verify'>;
  webhookUrl: (tenantId: string, channelId: string) => string | null;
  audit: (tenantId: string, actorId: string, action: 'saved' | 'removed', channel: { id: string; name: string }) => Promise<void>;
  warn: (message: string, detail?: unknown) => void;
  now: () => number;
}

export type ManageConversationChannelsUseCase = {
  list: (tenantId: string) => Promise<ConversationChannelView[]>;
  save: (tenantId: string, actorId: string, input: {
    id: string | null; settings: ConversationChannelSettings; accessToken: string | null; appSecret: string | null;
  }) => Promise<{ id: string }>;
  test: (tenantId: string, id: string) => Promise<ConversationChannelTestResult>;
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
      .map(({ settings, ...channel }) => ({
        ...settings,
        id: channel.id,
        displayPhone: channel.displayPhone,
        hasAccessToken: channel.hasAccessToken,
        hasAppSecret: channel.hasAppSecret,
        verifyToken: channel.verifyToken,
        lastReceivedAt: channel.lastReceivedAt,
        accessTokenExpiresAt: channel.accessTokenExpiresAt,
        credentialRefusedAt: channel.credentialRefusedAt,
        webhookUrl: deps.webhookUrl(tenantId, channel.id),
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
        const credential = { lineId: channel.settings.phoneNumberId, accessToken: secrets.accessToken };
        const { link, ...line } = await watchCredential(deps, channel, credential, () => deps.transport.verify(credential, channel.settings.accountId));
        await deps.channels.markVerified(tenantId, id, line);
        return { ok: true, displayPhone: line.displayPhone, error: null, link };
      } catch (error) {
        return { ok: false, displayPhone: null, error: error instanceof Error ? error.message : String(error), link: null };
      }
    },
    remove: async (tenantId, actorId, id) => {
      const channel = await existing(tenantId, id);
      await deps.channels.remove(tenantId, id);
      await deps.audit(tenantId, actorId, 'removed', { id, name: channel.settings.name });
    },
  };
};
