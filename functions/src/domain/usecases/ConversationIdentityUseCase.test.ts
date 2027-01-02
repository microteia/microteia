import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationContact, IConversationRepository, StoredConversationChannel } from '../repositories/IConversationRepository';
import type { PortalUserRecord } from '../repositories/IPortalRepository';
import type { ConversationRecord, ConversationThread } from '../schema/conversation/conversation';
import { conversationPolicyOf } from '../schema/conversation/conversation';
import { makeConversationIdentityUseCase } from './ConversationIdentityUseCase';
import { DomainError } from '../errors/DomainError';
import { makeFindConversationRecordsUseCase } from './FindConversationRecordsUseCase';
import { makeRecognizeConversationGuestUseCase } from './RecognizeConversationGuestUseCase';

const HOUR = 3_600_000;
const CONTACT = 'c'.repeat(40);
const actor = { id: 'eu', name: 'Eu', canManage: false };
const staff = { id: 'adm', name: 'Adm' };

const setup = () => {
  let now = 1_800_000_000_000;
  const state = {
    guests: new Map<string, PortalUserRecord>([['g1', { userId: 'g1', email: 'ana@x.com', displayName: 'Ana', subjectKeys: [], addedAt: now - HOUR }]]),
    recognized: 'g1' as string | null,
    settings: {} as Record<string, unknown>,
    records: [] as ConversationRecord[],
    emailProof: true, credential: true, sentToGuest: 0,
    thread: { id: 'th', contactId: CONTACT, channelId: 'c1', channelName: 'Principal', status: 'human', assigneeId: 'eu' } as ConversationThread,
    contact: {
      id: CONTACT, address: { userId: 'w1', phone: '557191234567' }, name: 'Ana W', openThreadId: 'th', lastThreadId: 'th', lastInboundAt: now, firstRef: 'r0',
    } as ConversationContact,
  };
  const stored: { id: string; text: string }[] = [];
  const conversations = {
    contactIdOf: () => CONTACT,
    inboundRef: (_channel: string, externalId: string) => externalId,
    getContact: async () => structuredClone(state.contact),
    getThread: async () => state.thread,
    changeContact: async (_t: string, _c: string, decide: Parameters<IConversationRepository['changeContact']>[2]) => {
      const { patch, result } = decide(structuredClone(state.contact));
      if (patch) Object.assign(state.contact, patch);
      return result;
    },
    linkedContacts: async () => [state.contact],
    codesSentTo: async () => state.sentToGuest,
    appendOutgoing: async (_t: string, _th: string, message: { id: string; text: string }, decide: (thread: ConversationThread, contact: ConversationContact) => { ok: boolean }) => {
      const decision = decide(state.thread, state.contact);
      if (!decision.ok) return decision;
      const created = !stored.some((one) => one.id === message.id);
      if (created) stored.push(message);
      return { ok: true, created, thread: state.thread, contact: state.contact, message: { status: 'sent' } };
    },
    settleOutgoing: vi.fn(async () => undefined),
  } as unknown as IConversationRepository;
  const send = vi.fn<(credential: unknown, to: unknown, content: { text: string }) => Promise<{ externalId: string }>>(async () => ({ externalId: 'o' }));
  const sendCode = vi.fn<(tenant: string, guest: PortalUserRecord, code: string, phone: string) => Promise<void>>(async () => undefined);
  const audit = vi.fn<(tenant: string, entry: { change: string }) => Promise<void>>(async () => undefined);
  const invite = vi.fn<(tenant: string, record: { email: string; recordId: string }) => Promise<void>>(async () => undefined);
  const useCase = makeConversationIdentityUseCase({
    channels: {
      get: async () => ({ tenantId: 't', id: 'c1', settings: { name: 'Principal', enabled: true, phoneNumberId: '1' } } as StoredConversationChannel),
      secrets: async () => ({ accessToken: 't', appSecret: 's' }), markCredentialRefused: async () => undefined,
    },
    conversations, transport: { send, phoneForms: (phone) => [phone] },
    portal: { getPortalUser: async (_t, id) => state.guests.get(id) ?? null },
    recognize: async () => (state.recognized ? state.guests.get(state.recognized) ?? null : null),
    records: async () => state.records, invite,
    policy: async () => conversationPolicyOf(state.settings),
    text: async (_t, key, params = {}) => [key, params.link].filter(Boolean).join(' '),
    acceptsEmailProof: async () => state.emailProof, canSendEmail: async () => state.credential,
    sendCode, audit, warn: () => undefined, now: () => now,
  });
  const said = (text: string, externalId = text) => useCase.readInbound('t', 'c1', {
    kind: 'message', lineId: '1', externalId, address: state.contact.address, contactName: '', sentAt: now, text,
    media: null, replyToExternalId: null, choice: null, unsupported: null,
  });
  const askLink = async (id = 'p1') => {
    await useCase.requestLink('t', 'th', actor, id, 'https://app.exemplo.com/qualquer');
    return new URL(send.mock.calls.at(-1)![2].text.split(' ')[1]).searchParams.get('token')!;
  };
  const askCode = async (id = 'p1') => {
    await useCase.requestCode('t', 'th', actor, id);
    return sendCode.mock.calls.at(-1)?.[2] ?? '';
  };
  return { state, stored, send, sendCode, audit, invite, useCase, said, askLink, askCode, advance: (ms: number) => { now += ms; state.contact.lastInboundAt = now; } };
};
let one: ReturnType<typeof setup>;
beforeEach(() => { one = setup(); });
const changes = () => one.audit.mock.calls.map(([, entry]) => entry.change);

describe('o link do portal', () => {
  it('vincula o contato ao convidado que confirmou, uma vez só', async () => {
    const token = await one.askLink();
    expect(one.stored[0].text).toBe('link private-link');
    expect(await one.useCase.preview('t', 'g1', token)).toEqual({ contactName: 'Ana W', contactPhone: '+55******4567', channelName: 'Principal' });
    expect(await one.useCase.verifiedGuest('t', CONTACT)).toBeNull();
    await one.useCase.confirm('t', 'g1', token);
    expect(await one.useCase.verifiedGuest('t', CONTACT)).toMatchObject({ userId: 'g1', name: 'Ana', method: 'portal-link' });
    expect(one.send.mock.calls.at(-1)![2].text).toBe('confirmed');
    await expect(one.useCase.confirm('t', 'g1', token)).rejects.toMatchObject({ reason: 'expired' });
    expect(changes()).toEqual(['linked']);
  });
  it('quem não é convidado vivo não confirma, e a tentativa fica registrada', async () => {
    const token = await one.askLink();
    one.state.guests.get('g1')!.suspended = true;
    for (const user of ['g1', 'estranho']) await expect(one.useCase.confirm('t', user, token)).rejects.toMatchObject({ reason: 'not-guest' });
    expect(changes()).toEqual(['refused', 'refused']);
  });
  it('não sai para endereço que não é seguro, nem o clique repetido manda dois', async () => {
    await expect(one.useCase.requestLink('t', 'th', actor, 'p', 'http://exemplo.com')).rejects.toMatchObject({ reason: 'identity-off' });
    await expect(one.useCase.requestLink('t', 'th', actor, 'p', 'javascript:alert(1)')).rejects.toMatchObject({ reason: 'identity-off' });
    await one.askLink('igual');
    await one.askLink('igual');
    expect(one.send).toHaveBeenCalledTimes(1);
  });
  it('só pede quem está com a conversa, dentro das 24 horas, e com o método ligado', async () => {
    const ask = () => one.useCase.requestLink('t', 'th', actor, 'p', 'https://x.com');
    one.state.thread = { ...one.state.thread, assigneeId: 'outra' };
    await expect(ask()).rejects.toMatchObject({ reason: 'not-assignee' });
    one.state.thread = { ...one.state.thread, assigneeId: 'eu' };
    one.state.contact.lastInboundAt -= 25 * HOUR;
    await expect(ask()).rejects.toMatchObject({ reason: 'window-closed' });
    one.state.settings['conversations.identityPortalLink'] = false;
    await expect(ask()).rejects.toMatchObject({ reason: 'identity-off' });
    expect(one.send).not.toHaveBeenCalled();
  });
  it('a recusa do provedor é dita a quem pediu, e o código não sai por e-mail sem a mensagem na conversa', async () => {
    one.send.mockRejectedValue(new Error('recusado'));
    expect(await one.useCase.requestCode('t', 'th', actor, 'p')).toEqual({ sent: false });
    expect(one.sendCode).not.toHaveBeenCalled();
  });
});

describe('convidar e confirmar', () => {
  const reader = { uid: 'eu', permissions: ['*'] };
  const record: ConversationRecord = { collection: 'clientes', recordId: 'a', screen: 'Cliente', title: 'Ana', email: 'ana@x.com', access: 'invitable' };
  const run = (id = 'p', target = { collection: 'clientes', recordId: 'a' }) => one.useCase.inviteAndRequestLink('t', 'th', actor, reader, id, 'https://app.exemplo.com', target);
  beforeEach(() => { one.state.records = [record]; });

  it('convida com o e-mail do cadastro e manda um link só, que confirma', async () => {
    expect(await run()).toEqual({ sent: true });
    expect(one.invite).toHaveBeenCalledWith('t', expect.objectContaining({ recordId: 'a', email: 'ana@x.com' }), actor);
    expect(one.send).toHaveBeenCalledTimes(1);
    expect(one.stored[0].text).toBe('link private-link');
    await one.useCase.confirm('t', 'g1', new URL(one.send.mock.calls[0][2].text.split(' ')[1]).searchParams.get('token')!);
    expect(await one.useCase.verifiedGuest('t', CONTACT)).not.toBeNull();
  });
  it('o clique repetido não convida nem manda outra vez', async () => {
    await run();
    one.state.records = [{ ...record, access: 'guest' }];
    await run();
    expect(one.invite).toHaveBeenCalledTimes(1);
    expect(one.send).toHaveBeenCalledTimes(1);
  });
  it('ninguém é convidado quando o link não sairia', async () => {
    const refused = async (reason: string) => { await expect(run()).rejects.toMatchObject({ reason }); };
    one.state.settings['conversations.identityPortalLink'] = false;
    await refused('identity-off');
    one.state.settings = {};
    one.state.thread = { ...one.state.thread, assigneeId: 'outra' };
    await refused('not-assignee');
    one.state.thread = { ...one.state.thread, assigneeId: 'eu' };
    one.state.contact.lastInboundAt -= 25 * HOUR;
    await refused('window-closed');
    expect(one.invite).not.toHaveBeenCalled();
  });
  it('o registro que o número não acha, ou sem e-mail, é recusado', async () => {
    await expect(run('p', { collection: 'clientes', recordId: 'outro' })).rejects.toMatchObject({ reason: 'not-invitable' });
    one.state.records = [{ ...record, email: null, access: 'no-email' }];
    await expect(run()).rejects.toMatchObject({ reason: 'not-invitable' });
    expect(one.stored).toHaveLength(0);
  });
  it('o convite recusado não deixa mensagem na conversa', async () => {
    one.invite.mockRejectedValueOnce(new DomainError('failed-precondition', 'x'));
    await expect(run()).rejects.toBeInstanceOf(DomainError);
    expect(one.stored).toHaveLength(0);
  });
  it('não se oferece onde o link, ou a entrada por e-mail, está desligado', async () => {
    expect(await one.useCase.records('t', 'th', reader)).toEqual([record]);
    one.state.emailProof = false;
    expect(await one.useCase.records('t', 'th', reader)).toBeNull();
    one.state.emailProof = true;
    one.state.settings['conversations.identityPortalLink'] = false;
    expect(await one.useCase.records('t', 'th', reader)).toBeNull();
  });
});

describe('o código por e-mail', () => {
  it('certo vincula, e o código nunca é gravado na conversa', async () => {
    const code = await one.askCode();
    expect(one.sendCode.mock.calls[0][3]).toBe('+55******4567');
    const read = await one.said(code, 'm1');
    expect(read).toMatchObject({ event: { text: '••••••' }, outcome: 'confirmed' });
    expect(await one.useCase.verifiedGuest('t', CONTACT)).toMatchObject({ userId: 'g1', method: 'code' });
    // A entrega repetida responde igual, e não registra de novo.
    expect((await one.said(code, 'm1')).outcome).toBe('confirmed');
    expect(changes()).toEqual(['linked']);
    expect(JSON.stringify([one.stored, one.state.contact, one.audit.mock.calls])).not.toContain(code);
  });
  it('desconhecido, sem direito e limite do destino: a mesma mensagem, e e-mail nenhum', async () => {
    const cases: ((state: typeof one.state) => void)[] = [
      (state) => { state.recognized = null; },
      (state) => { state.emailProof = false; },
      (state) => { state.guests.get('g1')!.identity = { provider: 'p' } as never; },
      (state) => { state.sentToGuest = 6; },
    ];
    for (const change of cases) {
      one = setup();
      change(one.state);
      expect(await one.useCase.requestCode('t', 'th', actor, 'p')).toEqual({ sent: true });
      expect(one.send.mock.calls[0][2]).toEqual({ text: 'code' });
      expect(one.sendCode).not.toHaveBeenCalled();
      expect(one.state.contact.codeRequest).toMatchObject({ userId: null, attemptsLeft: 5 });
      expect((await one.said('123456')).outcome).toBe('wrong');
    }
  });
  it('o quarto pedido na hora é recusado antes de mandar qualquer coisa', async () => {
    for (const id of ['a', 'b', 'c']) await one.askCode(id);
    await expect(one.askCode('d')).rejects.toMatchObject({ reason: 'identity-limit' });
    expect(one.stored).toHaveLength(3);
    one.advance(2 * HOUR);
    await one.askCode('e');
    expect(one.stored).toHaveLength(4);
  });
  it('sem conta de e-mail, quem atende fica sabendo', async () => {
    one.state.credential = false;
    await expect(one.askCode()).rejects.toMatchObject({ reason: 'no-email' });
  });
  it('o acesso perdido entre o pedido e a resposta vale como código vencido', async () => {
    const code = await one.askCode();
    one.state.guests.delete('g1');
    expect((await one.said(code)).outcome).toBe('expired');
    expect(one.state.contact.identity).toBeUndefined();
  });
});

describe('o vínculo não é o acesso', () => {
  beforeEach(async () => { await one.said(await one.askCode()); });
  const verified = async () => (await one.useCase.verifiedGuest('t', CONTACT)) !== null;

  it('cai com o prazo, com a suspensão, com a saída e com o convite refeito', async () => {
    expect(await verified()).toBe(true);
    const guest = one.state.guests.get('g1')!;
    guest.suspended = true;
    expect(await verified()).toBe(false);
    guest.suspended = false;
    one.state.guests.delete('g1');
    expect(await verified()).toBe(false);
    one.state.guests.set('g1', { ...guest, addedAt: one.state.contact.identity!.linkedAt + 1 });
    expect(await verified()).toBe(false);
    one.state.guests.set('g1', guest);
    expect(await verified()).toBe(true);
    one.advance(91 * 24 * HOUR);
    expect(await verified()).toBe(false);
  });
  it('o feito por código cai se o e-mail deixa de bastar para entrar no portal', async () => {
    one.state.emailProof = false;
    expect(await verified()).toBe(false);
  });
  it('o convidado só remove o próprio; remover derruba também o link ainda em aberto', async () => {
    const token = await one.askLink('p2');
    await one.useCase.remove('t', CONTACT, staff, 'outro');
    expect(await verified()).toBe(true);
    await one.useCase.remove('t', CONTACT, staff, 'g1');
    expect(await verified()).toBe(false);
    await expect(one.useCase.confirm('t', 'g1', token)).rejects.toMatchObject({ reason: 'expired' });
    expect(changes()).toEqual(['linked', 'removed']);
  });
  it('a lista mostra o telefone mascarado, e nunca o pedido', async () => {
    const [link] = await one.useCase.links('t');
    expect(link).toMatchObject({ contactPhone: '+55******4567', guestEmail: 'ana@x.com', method: 'code' });
    expect(Object.keys(link)).not.toContain('codeRequest');
  });
});

describe('de quem pode ser o número', () => {
  const phone = { key: 'celular', type: 'text', label: '', contact: 'phone', searchable: true };
  const recognize = (records: Record<string, Record<string, unknown>>, audience: Record<string, string[]>, fields: object[] = [phone]) => makeRecognizeConversationGuestUseCase({
    portal: {
      getScreens: async () => [{ collection: 'clientes', fields: [], portal: { subject: 'self' } }, { collection: 'pedidos', fields: [], portal: {} }] as never,
      audienceFor: async (_t, keys) => keys.flatMap((key) => audience[key] ?? []),
      getPortalUser: async (_t, userId) => ({ userId, email: `${userId}@x.com`, displayName: '', subjectKeys: [], ...(userId === 'suspenso' ? { suspended: true } : {}) }),
    },
    screens: async () => [{ id: 'clientes', fields }, { id: 'pedidos', fields }] as never,
    search: { searchCandidates: async (_t, collection) => (collection === 'clientes' ? Object.entries(records).map(([id, data]) => ({ id, data })) : [{ id: 'x', data: { celular: '71991234567' } }]) as never },
  }).execute('t', ['5571991234567']);

  it('um convidado vivo é reconhecido; dois, ou nenhum, não', async () => {
    const records = { a: { celular: '(71) 99123-4567' }, b: { celular: '(71) 99999-0000' } };
    expect(await recognize(records, { 'clientes/a': ['g1', 'suspenso'], 'clientes/b': ['g2'] })).toMatchObject({ userId: 'g1' });
    expect(await recognize(records, { 'clientes/a': ['g1', 'g2'] })).toBeNull();
    expect(await recognize(records, { 'clientes/b': ['g2'], 'pedidos/x': ['g3'] })).toBeNull();
  });
  it('só vale o campo que a tela declarou como telefone', async () => {
    expect(await recognize({ a: { celular: '71991234567' } }, { 'clientes/a': ['g1'] }, [{ ...phone, contact: undefined }])).toBeNull();
  });
});

describe('os cadastros com o número', () => {
  const fields = [
    { key: 'nome', type: 'text', label: '' }, { key: 'celular', type: 'text', label: '', contact: 'phone', searchable: true },
    { key: 'email', type: 'text', label: '', contact: 'email' },
  ];
  const DATA: Record<string, Record<string, unknown>> = {
    a: { nome: 'Ana', celular: '71991234567', email: 'inválido; Ana@X.com', donos: ['eu'] },
    b: { nome: 'Bia', celular: '71991234567', email: 'bia@x.com', donos: ['outra'] },
    c: { nome: 'Caio', celular: '71991234567', donos: ['eu'] },
    d: { nome: 'Davi', celular: '71999990000', email: 'davi@x.com', donos: ['eu'] },
  };
  const find = (permissions: string[], visibility?: object) => makeFindConversationRecordsUseCase({
    portal: {
      getScreens: async () => [{ collection: 'clientes', fields: [], portal: { subject: 'self' } }] as never,
      audienceFor: async (_t, keys) => (keys[0].endsWith('b') ? ['g2'] : []),
      getPortalUser: async (_t, userId) => ({ userId, email: '', displayName: '', subjectKeys: [] }),
    },
    schemaContext: async () => ({ screens: new Map([['clientes', { id: 'clientes', titleSingular: 'Cliente', titleFieldKey: 'nome', fields, ...visibility }]]) }) as never,
    search: { searchCandidates: async () => Object.entries(DATA).map(([id, data]) => ({ id, data })) as never, getRecords: async () => new Map() },
  }).execute('t', ['5571991234567'], { uid: 'eu', permissions });

  it('dizem quem já entra no portal, quem pode ser convidado e quem não tem e-mail', async () => {
    expect((await find(['clientes.read'])).map(({ title, email, access }) => [title, email, access])).toEqual([
      ['Ana', 'ana@x.com', 'invitable'], ['Bia', 'bia@x.com', 'guest'], ['Caio', null, 'no-email'],
    ]);
  });
  it('não mostram a coleção nem o registro que a pessoa não vê', async () => {
    expect(await find(['outra.read'])).toEqual([]);
    const seen = await find(['clientes.read'], { memberVisibility: { userFields: ['donos'] } });
    expect(seen.map((one) => one.title)).toEqual(['Ana', 'Caio']);
  });
});
