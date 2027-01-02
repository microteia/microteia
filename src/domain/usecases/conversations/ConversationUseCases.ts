import type { ConversationListQuery, ConversationMove, IConversationService, SaveConversationChannelInput } from '../../repositories/IConversationService';
import type {
  ConversationAgent,
  ConversationChannelTestResult,
  ConversationChannelView,
  ConversationIdentityLinkView,
  ConversationIdentityMethod,
  ConversationIdentityView,
  ConversationLinkPreview,
  ConversationRecord,
  ConversationMessage,
  ConversationThread,
} from '../../schema/conversation/conversation';
import { conversationChannelIssue } from '../../schema/conversation/conversation';
import { LocalizedError } from '../../errors/LocalizedError';

export type ConversationInboxUseCase = {
  watchThreads: (tenantId: string, query: ConversationListQuery, onChange: (value: ConversationThread[]) => void, onError: (error: Error) => void) => () => void;
  watchThread: (tenantId: string, threadId: string, onChange: (value: ConversationThread | null) => void, onError: (error: Error) => void) => () => void;
  watchMessages: (tenantId: string, threadId: string, max: number, onChange: (value: ConversationMessage[]) => void, onError: (error: Error) => void) => () => void;
  mediaUrl: (storagePath: string) => Promise<string>;
  move: (tenantId: string, threadId: string, move: ConversationMove) => Promise<void>;
  transfer: (tenantId: string, threadId: string, memberId: string) => Promise<void>;
  setTags: (tenantId: string, threadId: string, tagIds: readonly string[]) => Promise<void>;
  agents: (tenantId: string) => Promise<ConversationAgent[]>;
  reply: (tenantId: string, threadId: string, requestId: string, text: string) => Promise<boolean>;
  note: (tenantId: string, threadId: string, requestId: string, text: string) => Promise<void>;
  eraseContact: (tenantId: string, threadId: string) => Promise<void>;
};

export const makeConversationInboxUseCase = (service: IConversationService): ConversationInboxUseCase => ({
  watchThreads: (...args) => service.watchThreads(...args),
  watchThread: (...args) => service.watchThread(...args),
  watchMessages: (...args) => service.watchMessages(...args),
  mediaUrl: (storagePath) => service.mediaUrl(storagePath),
  move: (...args) => service.move(...args),
  transfer: (...args) => service.transfer(...args),
  setTags: (...args) => service.setTags(...args),
  agents: (tenantId) => service.agents(tenantId),
  reply: (...args) => service.reply(...args),
  note: (...args) => service.note(...args),
  eraseContact: (...args) => service.eraseContact(...args),
});

export type ManageConversationChannelsUseCase = {
  list: (tenantId: string) => Promise<ConversationChannelView[]>;
  save: (tenantId: string, input: SaveConversationChannelInput) => Promise<string>;
  test: (tenantId: string, id: string) => Promise<ConversationChannelTestResult>;
  remove: (tenantId: string, id: string) => Promise<void>;
};

export const makeManageConversationChannelsUseCase = (service: IConversationService): ManageConversationChannelsUseCase => ({
  list: (tenantId) => service.channels(tenantId),
  save: async (tenantId, input) => {
    const issue = conversationChannelIssue(input.settings);
    if (issue) throw new LocalizedError(issue);
    if (!input.id && (!input.accessToken || !input.appSecret)) throw new LocalizedError('@core.conversations/channel.issue.credentials');
    return service.saveChannel(tenantId, input);
  },
  test: (tenantId, id) => service.testChannel(tenantId, id),
  remove: (tenantId, id) => service.removeChannel(tenantId, id),
});

/** O pedido de prova, feito por quem atende. */
export type AskConversationIdentityUseCase = {
  view: (tenantId: string, threadId: string) => Promise<ConversationIdentityView>;
  ask: (tenantId: string, threadId: string, requestId: string, method: ConversationIdentityMethod) => Promise<boolean>;
  records: (tenantId: string, threadId: string) => Promise<ConversationRecord[] | null>;
  inviteAndAsk: (
    tenantId: string, threadId: string, requestId: string, record: Pick<ConversationRecord, 'collection' | 'recordId'>,
  ) => Promise<boolean>;
};

export const makeAskConversationIdentityUseCase = (service: IConversationService): AskConversationIdentityUseCase => ({
  view: (...args) => service.identity(...args),
  ask: (...args) => service.askIdentity(...args),
  records: (...args) => service.identityRecords(...args),
  inviteAndAsk: (...args) => service.inviteAndAsk(...args),
});

/** Os vínculos confirmados, vistos por quem administra o portal. */
export type ManageConversationLinksUseCase = {
  list: (tenantId: string) => Promise<ConversationIdentityLinkView[]>;
  remove: (tenantId: string, contactId: string) => Promise<void>;
};

export const makeManageConversationLinksUseCase = (service: IConversationService): ManageConversationLinksUseCase => ({
  list: (tenantId) => service.identityLinks(tenantId),
  remove: (...args) => service.removeIdentityLink(...args),
});

/** Os do próprio convidado, e a confirmação de um novo. */
export type MyConversationLinksUseCase = ManageConversationLinksUseCase & {
  preview: (tenantId: string, token: string) => Promise<ConversationLinkPreview>;
  confirm: (tenantId: string, token: string) => Promise<void>;
};

export const makeMyConversationLinksUseCase = (service: IConversationService): MyConversationLinksUseCase => ({
  list: (tenantId) => service.myIdentityLinks(tenantId),
  remove: (...args) => service.removeMyIdentityLink(...args),
  preview: (...args) => service.previewLink(...args),
  confirm: (...args) => service.confirmLink(...args),
});
