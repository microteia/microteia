import type {
  ConversationCodeOutcome,
  ConversationContact,
  IConversationChannelRepository,
  IConversationRepository,
} from '../repositories/IConversationRepository';
import type { InboundConversationMessage, IConversationTransport } from '../repositories/IConversationTransport';
import type { IPortalRepository, PortalUserRecord } from '../repositories/IPortalRepository';
import type {
  ConversationIdentityLinkView,
  ConversationIdentityMethod,
  ConversationIdentityView,
  ConversationLinkPreview,
  ConversationPolicy,
  ConversationRecord,
  ConversationThread,
} from '../schema/conversation/conversation';
import { conversationLinkPath, isOpenThread, isServiceWindowOpen, maskConversationPhone } from '../schema/conversation/conversation';
import type { RecordReader } from '../schema/memberVisibility';
import { sendAutomaticMessage } from '../services/conversations/automaticMessage';
import {
  IDENTITY_CODES_PER_DAY,
  IDENTITY_CODE_TTL_MS,
  IDENTITY_DESTINATION_WINDOW_MS,
  IDENTITY_LINK_TTL_MS,
  contactIdOfToken,
  isLinkTokenValid,
  newCodeRequest,
  newLinkRequest,
  readCodeAnswer,
  reserveCodeRequest,
} from '../services/conversations/identityProof';
import { watchCredential } from '../services/conversations/watchCredential';
import type { DeskActor } from './ConversationDeskUseCase';
import { ConversationRefused } from './ConversationDeskUseCase';
import { activeGuest } from './PortalAccessUseCases';

export type IdentityText = 'link' | 'private-link' | 'code' | 'confirmed' | 'wrong' | 'expired';
export type IdentityRefusal = 'expired' | 'not-guest';

export class ConversationIdentityRefused extends Error {
  constructor(readonly reason: IdentityRefusal) {
    super(reason);
    this.name = 'ConversationIdentityRefused';
  }
}

export interface IdentityAuditEntry {
  change: 'linked' | 'refused' | 'removed';
  method: ConversationIdentityMethod;
  actor: { id: string; name: string };
  contactId: string;
  contact: string;
  guest: string;
}

export interface ConversationIdentityDeps {
  channels: Pick<IConversationChannelRepository, 'get' | 'secrets' | 'markCredentialRefused'>;
  conversations: IConversationRepository;
  transport: Pick<IConversationTransport, 'send' | 'phoneForms'>;
  portal: Pick<IPortalRepository, 'getPortalUser'>;
  recognize: (tenantId: string, phones: readonly string[]) => Promise<PortalUserRecord | null>;
  /** Os cadastros com o número, que `reader` pode ver. */
  records: (tenantId: string, phones: readonly string[], reader: RecordReader) => Promise<ConversationRecord[]>;
  /** O convite de sempre, sem o e-mail de boas-vindas: a pessoa recebe um link só, o da conversa. */
  invite: (tenantId: string, record: ConversationRecord & { email: string }, actor: { id: string; name: string }) => Promise<void>;
  policy: (tenantId: string) => Promise<ConversationPolicy>;
  text: (tenantId: string, key: IdentityText, params?: Record<string, string>) => Promise<string>;
  /** O link de e-mail vale no portal deste escritório: o código por e-mail prova a mesma coisa, e vale quando ele vale. */
  acceptsEmailProof: (tenantId: string) => Promise<boolean>;
  canSendEmail: (tenantId: string) => Promise<boolean>;
  sendCode: (tenantId: string, guest: PortalUserRecord, code: string, contactPhone: string) => Promise<void>;
  audit: (tenantId: string, entry: IdentityAuditEntry) => Promise<void>;
  warn: (message: string, detail?: unknown) => void;
  now: () => number;
}

export interface VerifiedConversationGuest {
  userId: string;
  name: string;
  email: string;
  method: ConversationIdentityMethod;
  expiresAt: number;
}

export type ConversationIdentityUseCase = {
  /** Quem é esta pessoa AGORA: o vínculo dentro do prazo e o convite vivo. É por aqui que toda leitura futura passa. */
  verifiedGuest: (tenantId: string, contactId: string) => Promise<VerifiedConversationGuest | null>;
  view: (tenantId: string, threadId: string) => Promise<ConversationIdentityView>;
  /** `sent: false`: o provedor recusou, e o motivo está na mensagem. */
  requestLink: (tenantId: string, threadId: string, actor: DeskActor, requestId: string, origin: string) => Promise<{ sent: boolean }>;
  requestCode: (tenantId: string, threadId: string, actor: DeskActor, requestId: string) => Promise<{ sent: boolean }>;
  /** `null`: este escritório não convida por aqui. */
  records: (tenantId: string, threadId: string, reader: RecordReader) => Promise<ConversationRecord[] | null>;
  /** Convida a pessoa do cadastro e manda o link, num gesto só (#183). */
  inviteAndRequestLink: (
    tenantId: string, threadId: string, actor: DeskActor, reader: RecordReader, requestId: string, origin: string,
    target: { collection: string; recordId: string },
  ) => Promise<{ sent: boolean }>;
  /** Antes de gravar a mensagem: devolve-a mascarada, e o que responder. */
  readInbound: (
    tenantId: string, channelId: string, event: InboundConversationMessage,
  ) => Promise<{ event: InboundConversationMessage; outcome: ConversationCodeOutcome | null }>;
  preview: (tenantId: string, userId: string, token: string) => Promise<ConversationLinkPreview>;
  confirm: (tenantId: string, userId: string, token: string) => Promise<void>;
  /** Todos, ou só os de um convidado. */
  links: (tenantId: string, userId?: string) => Promise<ConversationIdentityLinkView[]>;
  /** Com `userId`, só remove se o vínculo for dele. */
  remove: (tenantId: string, contactId: string, actor: { id: string; name: string }, userId?: string) => Promise<void>;
};

const LINKS_MAX = 500;
const contactLabel = (contact: ConversationContact): string => contact.name || maskConversationPhone(contact.address.phone);
const minutes = (ms: number): string => String(Math.round(ms / 60_000));

/** Só a raiz de um endereço seguro: o link leva a pessoa a entrar numa conta. */
const safeOrigin = (origin: string): string | null => {
  try {
    const url = new URL(origin);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.origin : null;
  } catch {
    return null;
  }
};

/**
 * Quem está do outro lado (#179). O número diz de que conta a mensagem saiu; só a confirmação diz quem é.
 *
 * Nada do que a PESSOA recebe aqui depende de ela ter cadastro: a resposta ao desconhecido e ao cliente sem
 * endereço válido é a mesma, com as mesmas tentativas. O que difere — não haver convidado, o limite do destino, o
 * e-mail que falhou — vai para o log e para a Auditoria.
 */
export const makeConversationIdentityUseCase = (deps: ConversationIdentityDeps): ConversationIdentityUseCase => {
  const liveGuest = async (tenantId: string, userId: string, since?: number): Promise<PortalUserRecord | null> => {
    const guest = activeGuest(await deps.portal.getPortalUser(tenantId, userId));
    // Revogado e convidado de novo: o vínculo de antes não volta junto.
    return guest && (since === undefined || (guest.addedAt ?? 0) <= since) ? guest : null;
  };
  /** O código prova a caixa de e-mail. Quem precisa provar mais que isso para entrar não entra por ele. */
  const acceptsCode = async (tenantId: string, guest: PortalUserRecord | null): Promise<boolean> =>
    guest !== null && guest.email !== '' && !guest.identity && await deps.acceptsEmailProof(tenantId);

  const verified = async (tenantId: string, contact: ConversationContact | null): Promise<VerifiedConversationGuest | null> => {
    const link = contact?.identity;
    if (!link || link.expiresAt <= deps.now()) return null;
    const guest = await liveGuest(tenantId, link.userId, link.linkedAt);
    if (!guest || (link.method === 'code' && !(await acceptsCode(tenantId, guest)))) return null;
    return { userId: guest.userId, name: guest.displayName || guest.email, email: guest.email, method: link.method, expiresAt: link.expiresAt };
  };

  const linkFor = (guest: PortalUserRecord, method: ConversationIdentityMethod, channelName: string, validForMs: number) => ({
    userId: guest.userId, guestName: guest.displayName || guest.email, guestEmail: guest.email, method,
    linkedAt: deps.now(), expiresAt: deps.now() + validForMs, channelName,
  });

  const recordsOf = async (tenantId: string, contact: ConversationContact, reader: RecordReader): Promise<ConversationRecord[]> => (
    contact.address.phone ? deps.records(tenantId, deps.transport.phoneForms(contact.address.phone), reader) : []
  );

  const refusalToSend = (thread: ConversationThread, contact: ConversationContact, actor: DeskActor) => {
    if (!isOpenThread(thread.status)) return 'closed' as const;
    if (thread.assigneeId !== actor.id) return 'not-assignee' as const;
    return isServiceWindowOpen(contact.lastInboundAt, deps.now()) ? null : 'window-closed' as const;
  };

  /** O pedido de quem atende: as condições de uma resposta comum, e o texto gravado sem o segredo. */
  const send = async (
    tenantId: string, threadId: string, actor: DeskActor, requestId: string, method: ConversationIdentityMethod,
    prepare: (contact: ConversationContact, thread: ConversationThread) => Promise<{ stored: string; commit: () => Promise<{ text: string; after?: () => Promise<void> } | null> }>,
  ): Promise<{ sent: boolean }> => {
    const now = deps.now();
    if (!(await deps.policy(tenantId)).identity.methods.includes(method)) throw new ConversationRefused('identity-off');
    const thread = await deps.conversations.getThread(tenantId, threadId);
    const known = thread && await deps.conversations.getContact(tenantId, thread.contactId);
    if (!thread || !known) throw new ConversationRefused('not-found');
    const [channel, secrets] = await Promise.all([
      deps.channels.get(tenantId, thread.channelId), deps.channels.secrets(tenantId, thread.channelId),
    ]);
    if (!channel?.settings.enabled || !secrets?.accessToken) throw new ConversationRefused('no-credential');

    const { stored, commit } = await prepare(known, thread);
    const appended = await deps.conversations.appendOutgoing(
      tenantId, threadId,
      { id: requestId, direction: 'out', author: { kind: 'member', id: actor.id, name: actor.name }, text: stored, sentAt: now },
      (current, contact) => {
        const reason = refusalToSend(current, contact, actor);
        return reason ? { ok: false, reason } : { ok: true, patch: {} };
      },
    );
    if (!appended.ok) throw new ConversationRefused(appended.reason);
    if (!appended.created) return { sent: appended.message.status !== 'failed' };

    const settle = (result: { externalId: string } | { error: string }) => deps.conversations.settleOutgoing(tenantId, appended.thread, requestId, result);
    try {
      const ready = await commit();
      if (!ready) throw new ConversationRefused('identity-limit');
      const credential = { lineId: channel.settings.phoneNumberId, accessToken: secrets.accessToken };
      await settle(await watchCredential(deps, channel, credential, () => deps.transport.send(credential, appended.contact.address, { text: ready.text })));
      await ready.after?.();
      return { sent: true };
    } catch (error) {
      await settle({ error: error instanceof ConversationRefused ? '' : error instanceof Error ? error.message : String(error) });
      // A recusa do provedor fica na mensagem, como em qualquer resposta.
      if (error instanceof ConversationRefused) throw error;
      return { sent: false };
    }
  };

  /** O pedido apontado pelo token, se ainda vale, e o convidado que o abriu. */
  const openRequest = async (tenantId: string, userId: string, token: string) => {
    const contactId = contactIdOfToken(token);
    const contact = contactId && await deps.conversations.getContact(tenantId, contactId);
    if (!contact || !isLinkTokenValid(contact.linkRequest, token, deps.now())) throw new ConversationIdentityRefused('expired');
    const policy = await deps.policy(tenantId);
    if (!policy.identity.methods.includes('portal-link')) throw new ConversationIdentityRefused('expired');
    const guest = await liveGuest(tenantId, userId);
    if (!guest) {
      await deps.audit(tenantId, {
        change: 'refused', method: 'portal-link', actor: { id: userId, name: '' }, contactId: contact.id, contact: contactLabel(contact), guest: '',
      });
      throw new ConversationIdentityRefused('not-guest');
    }
    const thread = await deps.conversations.getThread(tenantId, contact.openThreadId ?? contact.lastThreadId ?? '-');
    return { contact, guest, thread, policy };
  };

  const linkMessage = (tenantId: string, origin: string) => {
    const base = safeOrigin(origin);
    if (!base) throw new ConversationRefused('identity-off');
    const textFor = (link: string): Promise<string> => deps.text(tenantId, 'link', { link, minutes: minutes(IDENTITY_LINK_TTL_MS) });
    return async (contact: ConversationContact) => ({
      // A conversa é lida pela equipe, e o link é da pessoa. Nem o endereço sem o token fica: ele parece o link
      // inteiro, e quem o abria chegava a uma página que não pergunta nada.
      stored: await textFor(await deps.text(tenantId, 'private-link')),
      commit: async () => {
        const { token, request } = newLinkRequest(contact.id, deps.now());
        await deps.conversations.changeContact(tenantId, contact.id, () => ({ patch: { linkRequest: request }, result: null }));
        return { text: await textFor(`${base}${conversationLinkPath(tenantId, token)}`) };
      },
    });
  };

  return {
    verifiedGuest: async (tenantId, contactId) => verified(tenantId, await deps.conversations.getContact(tenantId, contactId)),
    view: async (tenantId, threadId) => {
      const [thread, policy] = await Promise.all([deps.conversations.getThread(tenantId, threadId), deps.policy(tenantId)]);
      if (!thread) throw new ConversationRefused('not-found');
      const guest = await verified(tenantId, await deps.conversations.getContact(tenantId, thread.contactId));
      return {
        verified: guest && { name: guest.name, method: guest.method, expiresAt: guest.expiresAt },
        methods: policy.identity.methods,
      };
    },
    requestLink: async (tenantId, threadId, actor, requestId, origin) => (
      send(tenantId, threadId, actor, requestId, 'portal-link', linkMessage(tenantId, origin))
    ),
    records: async (tenantId, threadId, reader) => {
      const [thread, policy, acceptsEmail] = await Promise.all([
        deps.conversations.getThread(tenantId, threadId), deps.policy(tenantId), deps.acceptsEmailProof(tenantId),
      ]);
      const contact = thread && await deps.conversations.getContact(tenantId, thread.contactId);
      if (!contact) throw new ConversationRefused('not-found');
      return acceptsEmail && policy.identity.methods.includes('portal-link') ? recordsOf(tenantId, contact, reader) : null;
    },
    inviteAndRequestLink: async (tenantId, threadId, actor, reader, requestId, origin, target) => {
      const prepareLink = linkMessage(tenantId, origin);
      return send(tenantId, threadId, actor, requestId, 'portal-link', async (contact, thread) => {
        // Antes do convite, e de novo ao gravar a mensagem: ninguém ganha acesso por um link que não sairia.
        const refusal = refusalToSend(thread, contact, actor);
        if (refusal) throw new ConversationRefused(refusal);
        const record = (await recordsOf(tenantId, contact, reader))
          .find((one) => one.collection === target.collection && one.recordId === target.recordId);
        if (!record?.email) throw new ConversationRefused('not-invitable');
        // Quem já entra no portal só recebe o link: é o que o clique repetido encontra.
        if (record.access === 'invitable') await deps.invite(tenantId, { ...record, email: record.email }, actor);
        return prepareLink(contact);
      });
    },
    requestCode: (tenantId, threadId, actor, requestId) => send(tenantId, threadId, actor, requestId, 'code', async (contact) => {
      if (!(await deps.canSendEmail(tenantId))) throw new ConversationRefused('no-email');
      if (!reserveCodeRequest(contact.codeRequestedAt, deps.now())) throw new ConversationRefused('identity-limit');
      const text = await deps.text(tenantId, 'code', { minutes: minutes(IDENTITY_CODE_TTL_MS) });
      return {
        stored: text,
        commit: async () => {
          const { phone } = contact.address;
          const found = phone ? await deps.recognize(tenantId, deps.transport.phoneForms(phone)) : null;
          const eligible = await acceptsCode(tenantId, found) ? found : null;
          const since = deps.now() - IDENTITY_DESTINATION_WINDOW_MS;
          const crowded = eligible !== null && await deps.conversations.codesSentTo(tenantId, eligible.userId, since) >= IDENTITY_CODES_PER_DAY;
          if (crowded) deps.warn(`[conversations] Destination code limit reached in tenant ${tenantId}; no email was sent.`);
          const guest = crowded ? null : eligible;

          const { code, request } = newCodeRequest(guest?.userId ?? null, deps.now());
          const reserved = await deps.conversations.changeContact(tenantId, contact.id, (current) => {
            const codeRequestedAt = reserveCodeRequest(current?.codeRequestedAt, deps.now());
            return codeRequestedAt ? { patch: { codeRequestedAt, codeRequest: request }, result: true } : { patch: null, result: false };
          });
          if (!reserved) return null;
          return {
            text,
            after: async () => {
              if (!guest) return;
              await deps.sendCode(tenantId, guest, code, maskConversationPhone(phone))
                .catch((error: unknown) => deps.warn(`[conversations] The email with the code was not sent in tenant ${tenantId}:`, error));
            },
          };
        },
      };
    }),
    readInbound: async (tenantId, channelId, event) => {
      const silent = { event, outcome: null };
      const contactId = deps.conversations.contactIdOf(channelId, event.address);
      const known = await deps.conversations.getContact(tenantId, contactId);
      if (!known?.codeRequest) return silent;
      const ref = deps.conversations.inboundRef(channelId, event.externalId);
      const first = readCodeAnswer(known.codeRequest, event.text, ref, deps.now());
      if (!first.next) return { event: { ...event, text: first.text }, outcome: first.outcome };

      const { userId } = known.codeRequest;
      const [guest, policy, channel] = await Promise.all([
        userId ? liveGuest(tenantId, userId, known.codeRequest.sentAt) : null, deps.policy(tenantId), deps.channels.get(tenantId, channelId),
      ]);
      const mayLink = policy.identity.methods.includes('code') && await acceptsCode(tenantId, guest);
      const { reading, isNew } = await deps.conversations.changeContact(tenantId, contactId, (current) => {
        const read = readCodeAnswer(current?.codeRequest, event.text, ref, deps.now());
        if (!read.next) return { patch: null, result: { reading: read, isNew: false } };
        if (read.outcome !== 'confirmed') return { patch: { codeRequest: read.next }, result: { reading: read, isNew: true } };
        if (!guest || !mayLink || read.next.userId !== userId) {
          const next = { ...read.next, answers: { ...read.next.answers, [ref]: 'expired' as const } };
          return { patch: { codeRequest: next }, result: { reading: { ...read, outcome: 'expired' as const }, isNew: true } };
        }
        const identity = linkFor(guest, 'code', channel?.settings.name ?? '', policy.identity.validForMs);
        return { patch: { codeRequest: read.next, identity }, result: { reading: read, isNew: true } };
      });
      if (isNew && reading.outcome) {
        await deps.audit(tenantId, {
          change: reading.outcome === 'confirmed' ? 'linked' : 'refused', method: 'code', actor: { id: contactId, name: contactLabel(known) },
          contactId, contact: contactLabel(known), guest: reading.outcome === 'confirmed' ? guest?.displayName || guest?.email || '' : '',
        });
      }
      return { event: { ...event, text: reading.text }, outcome: reading.outcome };
    },
    preview: async (tenantId, userId, token) => {
      const { contact, thread } = await openRequest(tenantId, userId, token);
      return { contactName: contact.name, contactPhone: maskConversationPhone(contact.address.phone), channelName: thread?.channelName ?? '' };
    },
    confirm: async (tenantId, userId, token) => {
      const { contact, guest, thread, policy } = await openRequest(tenantId, userId, token);
      const identity = linkFor(guest, 'portal-link', thread?.channelName ?? '', policy.identity.validForMs);
      const spent = await deps.conversations.changeContact(tenantId, contact.id, (current) => (
        isLinkTokenValid(current?.linkRequest, token, deps.now())
          ? { patch: { linkRequest: null, identity }, result: true }
          : { patch: null, result: false }
      ));
      if (!spent) throw new ConversationIdentityRefused('expired');
      await deps.audit(tenantId, {
        change: 'linked', method: 'portal-link', actor: { id: userId, name: identity.guestName },
        contactId: contact.id, contact: contactLabel(contact), guest: identity.guestName,
      });
      // Daqui em diante o vínculo existe: não conseguir avisar na conversa não o desfaz.
      if (!thread || !isServiceWindowOpen(contact.lastInboundAt, deps.now())) return;
      try {
        const [channel, secrets] = await Promise.all([deps.channels.get(tenantId, thread.channelId), deps.channels.secrets(tenantId, thread.channelId)]);
        if (!channel?.settings.enabled || !secrets?.accessToken) return;
        await sendAutomaticMessage(
          deps, channel, { lineId: channel.settings.phoneNumberId, accessToken: secrets.accessToken },
          { threadId: thread.id, address: contact.address },
          { id: `linked-${identity.linkedAt}`, text: await deps.text(tenantId, 'confirmed') },
        );
      } catch (error) {
        deps.warn(`[conversations] Identity linked, but the notice was not sent in thread ${thread.id}:`, error);
      }
    },
    links: async (tenantId, userId) => {
      const contacts = await deps.conversations.linkedContacts(tenantId, { ...(userId ? { userId } : {}), now: deps.now(), max: LINKS_MAX });
      return contacts.flatMap((contact): ConversationIdentityLinkView[] => (contact.identity ? [{
        contactId: contact.id, contactName: contact.name, contactPhone: maskConversationPhone(contact.address.phone),
        channelName: contact.identity.channelName, guestName: contact.identity.guestName, guestEmail: contact.identity.guestEmail,
        method: contact.identity.method, linkedAt: contact.identity.linkedAt, expiresAt: contact.identity.expiresAt,
      }] : []));
    },
    remove: async (tenantId, contactId, actor, userId) => {
      const removed = await deps.conversations.changeContact(tenantId, contactId, (contact) => {
        const link = contact?.identity;
        if (!contact || !link || (userId !== undefined && link.userId !== userId)) return { patch: null, result: null };
        // Os pedidos em aberto saem juntos: um link já enviado refaria o que acabou de ser desfeito.
        return { patch: { identity: null, linkRequest: null, codeRequest: null }, result: { contact, link } };
      });
      if (!removed) return;
      await deps.audit(tenantId, {
        change: 'removed', method: removed.link.method, actor, contactId, contact: contactLabel(removed.contact), guest: removed.link.guestName,
      });
    },
  };
};
