import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { getDb, initFirebase } from '../functions/src/infrastructure/firebase/initFirebase';
import { FirestoreConversationRepository } from '../functions/src/data/repositories/FirestoreConversationRepository';
import { FirestoreConversationChannelRepository } from '../functions/src/data/repositories/FirestoreConversationChannelRepository';
import type { StoredConversationChannel } from '../functions/src/domain/repositories/IConversationRepository';
import type { InboundConversationMessage } from '../functions/src/domain/repositories/IConversationTransport';
import { conversationChoiceId } from '../functions/src/domain/services/conversations/conversationRouting';
import { makeConversationDeskUseCase } from '../functions/src/domain/usecases/ConversationDeskUseCase';
import { TENANT, testEnv } from './helpers';

/** As conversas contra o Firestore de verdade (#178): é na transação que moram a repetição, a corrida e a junção. */
let env: RulesTestEnvironment;
let db: ReturnType<typeof getDb>;
let removed: string[] = [];
const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const channel = { tenantId: TENANT, id: 'c1', settings: { name: 'Principal', transport: 'whatsapp-cloud', phoneNumberId: '111', accountId: '', enabled: true } } as StoredConversationChannel;
const message = (externalId: string, sentAt: number, patch: Partial<InboundConversationMessage> = {}): InboundConversationMessage => ({
  kind: 'message', lineId: '111', externalId, address: { userId: 'BR.1', phone: '+5571' }, contactName: 'Ana', sentAt, text: externalId,
  media: null, replyToExternalId: null, choice: null, unsupported: null, ...patch,
});
const repository = () => new FirestoreConversationRepository(db, {
  save: async () => ({ storagePath: '', contentType: '' }),
  remove: async (paths) => { removed.push(...paths); },
});
const receive = (event: InboundConversationMessage, now = NOW) =>
  repository().recordInbound(TENANT, channel, event, { now, continueWithinMs: 72 * HOUR });
const at = (path: string) => db.collection(`tenants/${TENANT}/${path}`);
const texts = async (threadId: string) =>
  (await at(`conversationThreads/${threadId}/messages`).orderBy('sentAt').get()).docs.map((one) => one.get('text'));
const close = (id: string, closedAt = NOW) => repository().transition(TENANT, id, () => ({ ok: true, patch: { status: 'closed', closedAt } }));
const desk = (send = async () => ({ externalId: 'out-1' })) => makeConversationDeskUseCase({
  channels: { get: async () => channel, secrets: async () => ({ accessToken: 't', appSecret: 's' }), markCredentialRefused: async () => undefined },
  conversations: repository(), transport: { send }, audit: async () => undefined, warn: () => undefined, now: () => NOW,
});
const actor = (id: string, canManage = false) => ({ id, name: `nome de ${id}`, canManage });

beforeAll(async () => {
  env = await testEnv();
  process.env.GCLOUD_PROJECT = 'demo-microteia';
  initFirebase();
  db = getDb();
});
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { removed = []; await env.clearFirestore(); });

describe('recordInbound', () => {
  it('a mesma entrega duas vezes aparece uma vez, e fora de ordem fica na ordem certa', async () => {
    const second = await receive(message('b', NOW + 2));
    await receive(message('a', NOW + 1));
    expect((await receive(message('b', NOW + 2)))?.outcome).toBe('duplicate');
    const id = second!.thread.id;
    expect(await texts(id)).toEqual(['a', 'b']);
    expect((await at('conversationThreads').doc(id).get()).data()).toMatchObject({ unread: 2, preview: 'b', lastMessageAt: NOW + 2 });
  });

  it('as primeiras mensagens ao mesmo tempo abrem uma conversa só', async () => {
    const records = await Promise.all(['a', 'b', 'c', 'd'].map((id, index) => receive(message(id, NOW + index))));
    expect(new Set(records.map((one) => one!.thread.id)).size).toBe(1);
    expect((await at('conversationThreads').get()).size).toBe(1);
    expect(await texts(records[0]!.thread.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('dentro do prazo nasce ligada à anterior; "mesmo assunto" junta tudo na anterior', async () => {
    const first = (await receive(message('a', NOW)))!;
    await close(first.thread.id);
    const provisional = (await receive(message('b', NOW + HOUR), NOW + HOUR))!;
    expect(provisional.thread.id).not.toBe(first.thread.id);
    expect(provisional.thread.continuationOf).toBe(first.thread.id);
    await desk().setTags(TENANT, first.thread.id, ['antiga', 'antiga']);
    await desk().setTags(TENANT, provisional.thread.id, ['nova']);

    const joined = (await receive(message('c', NOW + 2 * HOUR, { choice: conversationChoiceId({ action: 'continue', threadId: provisional.thread.id }) }), NOW + 2 * HOUR))!;
    expect(joined.thread).toMatchObject({ id: first.thread.id, status: 'queued', closedAt: null, continuationOf: null, tagIds: ['antiga', 'nova'] });
    expect(await texts(first.thread.id)).toEqual(['a', 'b', 'c']);
    expect((await at('conversationThreads').get()).size).toBe(1);
    // A marca acompanhou a mensagem: a entrega repetida ainda é reconhecida depois da junção.
    expect((await receive(message('b', NOW + HOUR)))?.outcome).toBe('duplicate');
  });

  it('fora do prazo é outra conversa, sem ligação', async () => {
    const first = (await receive(message('a', NOW)))!;
    await close(first.thread.id);
    const later = (await receive(message('b', NOW + 100 * HOUR), NOW + 100 * HOUR))!;
    expect(later.thread.continuationOf).toBeNull();
    expect(later.thread.id).not.toBe(first.thread.id);
  });

  it('citar uma mensagem de conversa encerrada a reabre', async () => {
    const first = (await receive(message('a', NOW)))!;
    await close(first.thread.id);
    const reply = (await receive(message('b', NOW + 100 * HOUR, { replyToExternalId: 'a' }), NOW + 100 * HOUR))!;
    expect(reply.thread).toMatchObject({ id: first.thread.id, status: 'queued' });
    expect(reply.message.replyTo).toBe(first.message.id);
  });
});

describe('o atendimento', () => {
  it('dois assumem ao mesmo tempo: um fica, e o outro sabe com quem está', async () => {
    const { thread } = (await receive(message('a', NOW)))!;
    const outcomes = await Promise.allSettled([desk().claim(TENANT, thread.id, actor('u1')), desk().claim(TENANT, thread.id, actor('u2'))]);
    const [lost] = outcomes.filter((one) => one.status === 'rejected');
    expect(outcomes.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    const winner = (await at('conversationThreads').doc(thread.id).get()).get('assigneeName');
    expect(lost.reason).toMatchObject({ reason: 'taken', assigneeName: winner });
  });

  it('a resposta sai uma vez por pedido, e o aviso de entrega a encontra', async () => {
    const { thread } = (await receive(message('a', NOW)))!;
    let sent = 0;
    const service = desk(async () => { sent += 1; return { externalId: 'out-1' }; });
    await service.claim(TENANT, thread.id, actor('u1'));
    await service.reply(TENANT, thread.id, actor('u1'), 'pedido-0000000001', 'olá');
    await service.reply(TENANT, thread.id, actor('u1'), 'pedido-0000000001', 'olá');
    expect(sent).toBe(1);
    expect(await repository().applyStatus(TENANT, 'c1', 'out-1', 'failed', '131026: undeliverable')).toBe('applied');
    expect((await at(`conversationThreads/${thread.id}/messages`).doc('pedido-0000000001').get()).data())
      .toMatchObject({ status: 'failed', error: '131026: undeliverable' });
    expect(await repository().applyStatus(TENANT, 'c1', 'nunca-vista', 'read', null)).toBe('unknown');
  });

  it('com a janela fechada nada é gravado nem enviado', async () => {
    const { thread } = (await receive(message('a', NOW - 25 * HOUR), NOW - 25 * HOUR))!;
    let sent = 0;
    const service = desk(async () => { sent += 1; return { externalId: 'x' }; });
    await service.claim(TENANT, thread.id, actor('u1'));
    await expect(service.reply(TENANT, thread.id, actor('u1'), 'pedido-0000000002', 'olá')).rejects.toMatchObject({ reason: 'window-closed' });
    expect(sent).toBe(0);
    expect(await texts(thread.id)).toEqual(['a']);
  });
});

describe('a credencial do canal', () => {
  it('a recusa só acusa o token gravado, e gravar outro — ou um teste que passa — a apaga', async () => {
    const channels = new FirestoreConversationChannelRepository(db);
    const save = (id: string | null, accessToken: string | null) => channels.save({
      tenantId: TENANT, id, settings: channel.settings, accessToken, appSecret: 's', actorId: 'u1', now: NOW,
    });
    const id = await save(null, 'velho');
    const state = async () => { const one = await channels.get(TENANT, id); return [one?.credentialRefusedAt, one?.accessTokenExpiresAt]; };

    await channels.markVerified(TENANT, id, { displayPhone: '+1', accessTokenExpiresAt: 7 });
    await channels.markCredentialRefused(TENANT, id, 'velho', NOW);
    await channels.markCredentialRefused(TENANT, id, 'velho', NOW + 1);
    expect(await state()).toEqual([NOW, 7]);
    await save(id, null);
    expect(await state()).toEqual([NOW, 7]);
    await save(id, 'novo');
    expect(await state()).toEqual([null, null]);
    await channels.markCredentialRefused(TENANT, id, 'velho', NOW);
    expect(await state()).toEqual([null, null]);
    await channels.markCredentialRefused(TENANT, id, 'novo', NOW);
    await channels.markVerified(TENANT, id, { displayPhone: '+1', accessTokenExpiresAt: null });
    expect(await state()).toEqual([null, null]);
  });
});

describe('o que é apagado', () => {
  const withFile = async (externalId: string, sentAt: number, userId: string) => {
    const record = (await receive(message(externalId, sentAt, { address: { userId, phone: null }, media: { kind: 'image', externalId: 'm', name: '', contentType: '' } })))!;
    await repository().setMedia(TENANT, record.ref, { kind: 'image', name: '', contentType: 'image/png', size: 1, state: 'stored', storagePath: `arquivo-${externalId}` });
    return record;
  };
  const left = async () => Promise.all(['conversationThreads', 'conversationContacts', 'conversationMessageRefs'].map(async (name) => (await at(name).get()).size));

  it('a pedido da pessoa, tudo dela — e só dela', async () => {
    const ana = await withFile('a', NOW, 'BR.1');
    await close(ana.thread.id, NOW - 90 * HOUR);
    await withFile('b', NOW + 1, 'BR.1');
    await withFile('c', NOW, 'BR.2');
    await repository().enqueue([
      { tenantId: TENANT, channelId: 'c1', event: message('na-fila', NOW, { address: { userId: 'BR.1', phone: null } }) },
      { tenantId: TENANT, channelId: 'c1', event: message('de-outro', NOW, { address: { userId: 'BR.2', phone: null } }) },
    ], NOW);
    expect(await repository().eraseContact(TENANT, ana.contact.id)).toEqual({ threads: 2 });
    expect((await at('conversationEvents').get()).docs.map((one) => one.get('event.externalId'))).toEqual(['de-outro']);
    expect(removed.sort()).toEqual(['arquivo-a', 'arquivo-b']);
    expect(await left()).toEqual([1, 1, 1]);
    expect((await db.collectionGroup('messages').get()).size).toBe(1);
  });

  it('no fim do prazo, a conversa com as mensagens, as marcas e os arquivos', async () => {
    await withFile('velha', NOW - 100 * HOUR, 'BR.1');
    await withFile('nova', NOW, 'BR.2');
    expect(await repository().purgeThreadsBefore(TENANT, NOW - HOUR, 20)).toBe(1);
    expect(removed).toEqual(['arquivo-velha']);
    expect(await left()).toEqual([1, 1, 1]);
  });
});

describe('a fila e o canal', () => {
  it('a entrega repetida não enfileira de novo', async () => {
    const queued = { tenantId: TENANT, channelId: 'c1', event: message('a', NOW) };
    await repository().enqueue([queued, queued], NOW);
    await repository().enqueue([queued], NOW);
    expect((await at('conversationEvents').get()).size).toBe(1);
    expect(await repository().purgeEventsBefore(TENANT, NOW + 1, 10)).toBe(1);
  });

  it('salvar sem segredo mantém o gravado; remover apaga a credencial e o escritório continua achável', async () => {
    const channels = new FirestoreConversationChannelRepository(db);
    const input = { tenantId: TENANT, settings: channel.settings, actorId: 'u', now: NOW };
    const id = await channels.save({ ...input, id: null, accessToken: 'tok', appSecret: 'sec' });
    const { verifyToken } = (await channels.get(TENANT, id))!;
    await channels.save({ ...input, id, accessToken: 'novo', appSecret: null });
    expect(await channels.secrets(TENANT, id)).toEqual({ accessToken: 'novo', appSecret: 'sec' });
    expect((await channels.get(TENANT, id))!.verifyToken).toBe(verifyToken);
    await channels.remove(TENANT, id);
    expect(await channels.get(TENANT, id)).toBeNull();
    expect(await channels.secrets(TENANT, id)).toBeNull();
    expect(await channels.tenantIds()).toEqual([TENANT]);
  });
});

describe('a identidade do contato', () => {
  const identity = (userId: string, expiresAt: number) => ({
    userId, guestName: userId, guestEmail: `${userId}@x.com`, method: 'code' as const, linkedAt: NOW, expiresAt, channelName: 'Principal',
  });
  const contactOf = (userId: string) => repository().contactIdOf('c1', { userId, phone: null });
  const link = (userId: string, patch: object) =>
    repository().changeContact(TENANT, contactOf(userId), () => ({ patch, result: null }));

  it('a mensagem nova não apaga o vínculo nem o pedido em aberto', async () => {
    await receive(message('a', NOW));
    await link('BR.1', { identity: identity('g1', NOW + HOUR), linkRequest: { hash: 'h', expiresAt: NOW + HOUR } });
    await receive(message('b', NOW + 1));
    expect(await repository().getContact(TENANT, contactOf('BR.1'))).toMatchObject({
      identity: { userId: 'g1' }, linkRequest: { hash: 'h' }, lastInboundAt: NOW + 1,
    });
  });

  it('duas confirmações simultâneas do mesmo pedido: uma só o gasta', async () => {
    await receive(message('a', NOW));
    await link('BR.1', { linkRequest: { hash: 'h', expiresAt: NOW + HOUR } });
    const spend = () => repository().changeContact(TENANT, contactOf('BR.1'), (contact) => (
      contact?.linkRequest ? { patch: { linkRequest: null }, result: true } : { patch: null, result: false }
    ));
    expect((await Promise.all([spend(), spend(), spend()])).filter(Boolean)).toHaveLength(1);
  });

  it('a lista traz os que valem, de todos ou de um convidado; e conta os códigos do destino', async () => {
    for (const [user, guest, expiresAt] of [['BR.1', 'g1', NOW + HOUR], ['BR.2', 'g1', NOW - 1], ['BR.3', 'g2', NOW + 2 * HOUR]] as const) {
      await receive(message(user, NOW, { address: { userId: user, phone: null } }));
      await link(user, { identity: identity(guest, expiresAt), codeRequestedAt: [NOW - HOUR, NOW], codeRequest: { userId: guest } });
    }
    const users = async (userId?: string) => (await repository().linkedContacts(TENANT, { ...(userId ? { userId } : {}), now: NOW, max: 10 }))
      .map((one) => one.address.userId);
    expect(await users()).toEqual(['BR.3', 'BR.1']);
    expect(await users('g1')).toEqual(['BR.1']);
    expect(await repository().codesSentTo(TENANT, 'g1', NOW - 1)).toBe(2);
    expect(await repository().codesSentTo(TENANT, 'ninguem', 0)).toBe(0);
  });

  it('apagar os dados do contato leva o vínculo junto', async () => {
    await receive(message('a', NOW));
    await link('BR.1', { identity: identity('g1', NOW + HOUR) });
    await repository().eraseContact(TENANT, contactOf('BR.1'));
    expect(await repository().linkedContacts(TENANT, { now: NOW, max: 10 })).toEqual([]);
  });
});
