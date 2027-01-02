import type { IConversationChannelRepository, IConversationRepository, DecideThread, ThreadRefusal } from '../repositories/IConversationRepository';
import type { IConversationTransport } from '../repositories/IConversationTransport';
import type { ConversationThread } from '../schema/conversation/conversation';
import { isOpenThread, isServiceWindowOpen } from '../schema/conversation/conversation';
import { watchCredential } from '../services/conversations/watchCredential';

export interface DeskActor {
  id: string;
  name: string;
  /** Tem `conversation-inbox.manage`: age na conversa que está com outra pessoa. */
  canManage: boolean;
}

export class ConversationRefused extends Error {
  constructor(readonly reason: ThreadRefusal | 'no-credential' | 'identity-off' | 'identity-limit' | 'no-email' | 'not-invitable', readonly assigneeName = '') {
    super(reason);
    this.name = 'ConversationRefused';
  }
}

export type DeskAuditAction = 'claimed' | 'released' | 'transferred' | 'closed' | 'reopened' | 'erased';

export interface ConversationDeskDeps {
  channels: Pick<IConversationChannelRepository, 'get' | 'secrets' | 'markCredentialRefused'>;
  conversations: IConversationRepository;
  transport: Pick<IConversationTransport, 'send'>;
  audit: (tenantId: string, actor: DeskActor, action: DeskAuditAction, thread: ConversationThread, detail?: { member: string }) => Promise<void>;
  warn: (message: string, detail?: unknown) => void;
  now: () => number;
}

export type ConversationDeskUseCase = {
  claim: (tenantId: string, threadId: string, actor: DeskActor) => Promise<void>;
  release: (tenantId: string, threadId: string, actor: DeskActor) => Promise<void>;
  transfer: (tenantId: string, threadId: string, actor: DeskActor, member: { id: string; name: string }) => Promise<void>;
  close: (tenantId: string, threadId: string, actor: DeskActor) => Promise<void>;
  reopen: (tenantId: string, threadId: string, actor: DeskActor) => Promise<void>;
  markRead: (tenantId: string, threadId: string, actor: DeskActor) => Promise<void>;
  /** Classificar não é atender: vale para quem responde, esteja com quem estiver a conversa, e na encerrada também. */
  setTags: (tenantId: string, threadId: string, tagIds: readonly string[]) => Promise<void>;
  note: (tenantId: string, threadId: string, actor: DeskActor, requestId: string, text: string) => Promise<void>;
  /** A recusa do provedor não lança: fica na mensagem, com o motivo, onde quem atende a vê. */
  reply: (tenantId: string, threadId: string, actor: DeskActor, requestId: string, text: string) => Promise<{ sent: boolean }>;
  erase: (tenantId: string, threadId: string, actor: DeskActor) => Promise<{ threads: number }>;
};

const queued = { status: 'queued', assigneeId: null, assigneeName: '' } as const;

const heldBy = (thread: ConversationThread, actor: DeskActor): boolean => thread.assigneeId === actor.id;

/** O atendimento. Quem está com a conversa age nela; tomar a de outro é de quem gerencia. */
export const makeConversationDeskUseCase = (deps: ConversationDeskDeps): ConversationDeskUseCase => {
  const move = async (tenantId: string, threadId: string, decide: DecideThread): Promise<ConversationThread> => {
    const result = await deps.conversations.transition(tenantId, threadId, decide);
    if (!result.ok) throw new ConversationRefused(result.reason, result.thread?.assigneeName ?? '');
    return result.thread;
  };
  /** Aberta e com quem age — ou com quem gerencia. */
  const whenHeld = (actor: DeskActor, patch: Partial<ConversationThread>): DecideThread => (thread) => {
    if (!isOpenThread(thread.status)) return { ok: false, reason: 'closed' };
    if (thread.status === 'human' && !heldBy(thread, actor) && !actor.canManage) return { ok: false, reason: 'not-assignee' };
    return { ok: true, patch };
  };

  return {
    claim: async (tenantId, threadId, actor) => {
      let already = false;
      const thread = await move(tenantId, threadId, (current) => {
        if (!isOpenThread(current.status)) return { ok: false, reason: 'closed' };
        already = heldBy(current, actor);
        if (already) return { ok: true, patch: {} };
        if (current.status === 'human' && !actor.canManage) return { ok: false, reason: 'taken' };
        return { ok: true, patch: { status: 'human', assigneeId: actor.id, assigneeName: actor.name } };
      });
      if (!already) await deps.audit(tenantId, actor, 'claimed', thread);
    },
    release: async (tenantId, threadId, actor) => {
      await deps.audit(tenantId, actor, 'released', await move(tenantId, threadId, whenHeld(actor, queued)));
    },
    transfer: async (tenantId, threadId, actor, member) => {
      const thread = await move(tenantId, threadId, whenHeld(actor, { status: 'human', assigneeId: member.id, assigneeName: member.name }));
      await deps.audit(tenantId, actor, 'transferred', thread, { member: member.name });
    },
    close: async (tenantId, threadId, actor) => {
      const patch = { status: 'closed', closedAt: deps.now(), unread: 0, unreadSinceRef: null, continuationOf: null } as const;
      await deps.audit(tenantId, actor, 'closed', await move(tenantId, threadId, whenHeld(actor, patch)));
    },
    reopen: async (tenantId, threadId, actor) => {
      const thread = await move(tenantId, threadId, (current, contact) => {
        if (isOpenThread(current.status)) return { ok: false, reason: 'not-closed' };
        if (contact.openThreadId) return { ok: false, reason: 'other-open' };
        return {
          ok: true,
          patch: { status: 'human', assigneeId: actor.id, assigneeName: actor.name, closedAt: null, lastInboundAt: contact.lastInboundAt },
        };
      });
      await deps.audit(tenantId, actor, 'reopened', thread);
    },
    markRead: async (tenantId, threadId, actor) => {
      // Só quem está com ela: um colega que espia não pode apagar o aviso de quem precisa responder.
      await move(tenantId, threadId, (thread) => ({
        ok: true,
        patch: heldBy(thread, actor) && thread.unread > 0 ? { unread: 0, unreadSinceRef: null } : {},
      }));
    },
    setTags: async (tenantId, threadId, tagIds) => {
      await move(tenantId, threadId, () => ({ ok: true, patch: { tagIds: [...new Set(tagIds)] } }));
    },
    note: async (tenantId, threadId, actor, requestId, text) => {
      const result = await deps.conversations.appendOutgoing(
        tenantId, threadId,
        { id: requestId, direction: 'note', author: { kind: 'member', id: actor.id, name: actor.name }, text, sentAt: deps.now() },
        () => ({ ok: true, patch: {} }),
      );
      if (!result.ok) throw new ConversationRefused(result.reason);
    },
    reply: async (tenantId, threadId, actor, requestId, text) => {
      const now = deps.now();
      const result = await deps.conversations.appendOutgoing(
        tenantId, threadId,
        { id: requestId, direction: 'out', author: { kind: 'member', id: actor.id, name: actor.name }, text, sentAt: now },
        (thread, contact) => {
          if (!isOpenThread(thread.status)) return { ok: false, reason: 'closed' };
          if (!heldBy(thread, actor)) return { ok: false, reason: 'not-assignee' };
          if (!isServiceWindowOpen(contact.lastInboundAt, now)) return { ok: false, reason: 'window-closed' };
          return { ok: true, patch: {} };
        },
      );
      if (!result.ok) throw new ConversationRefused(result.reason);
      // O mesmo pedido de novo: a mensagem já saiu, ou está saindo em outra chamada.
      if (!result.created) return { sent: result.message.status !== 'failed' };

      const settle = (outcome: { externalId: string } | { error: string }): Promise<void> =>
        deps.conversations.settleOutgoing(tenantId, result.thread, requestId, outcome);
      try {
        const [channel, secrets] = await Promise.all([
          deps.channels.get(tenantId, result.thread.channelId),
          deps.channels.secrets(tenantId, result.thread.channelId),
        ]);
        if (!channel?.settings.enabled || !secrets?.accessToken) throw new ConversationRefused('no-credential');
        const credential = { lineId: channel.settings.phoneNumberId, accessToken: secrets.accessToken };
        const sent = await watchCredential(deps, channel, credential, () => deps.transport.send(credential, result.contact.address, { text }));
        await settle(sent);
        return { sent: true };
      } catch (error) {
        await settle({ error: error instanceof ConversationRefused ? '' : error instanceof Error ? error.message : String(error) });
        if (error instanceof ConversationRefused) throw error;
        return { sent: false };
      }
    },
    erase: async (tenantId, threadId, actor) => {
      const thread = await move(tenantId, threadId, () => ({ ok: true, patch: {} }));
      const erased = await deps.conversations.eraseContact(tenantId, thread.contactId);
      await deps.audit(tenantId, actor, 'erased', thread);
      return erased;
    },
  };
};
