import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { IConversationChannelRepository, IConversationRepository, InboundRecord, StoredConversationChannel } from '../repositories/IConversationRepository';
import type { ConversationEvent, IConversationTransport, InboundConversationMessage } from '../repositories/IConversationTransport';
import { ConversationTransportError } from '../repositories/IConversationTransport';
import type { ConversationMedia, ConversationThread } from '../schema/conversation/conversation';
import type { ConversationIdentityUseCase } from './ConversationIdentityUseCase';
import { makeManageConversationChannelsUseCase } from './ManageConversationChannelsUseCase';
import { makeProcessConversationEventUseCase } from './ProcessConversationEventUseCase';
import { makeReceiveConversationEventsUseCase } from './ReceiveConversationEventsUseCase';
import { makeSweepConversationsUseCase } from './SweepConversationsUseCase';

const NOW = 1_800_000_000_000;
const channelOf = (id: string, phoneNumberId: string, enabled = true): StoredConversationChannel => ({
  tenantId: 't', id, settings: { name: id, transport: 'whatsapp-cloud', phoneNumberId, accountId: '71', enabled }, displayPhone: null,
  verifyToken: 'senha', hasAccessToken: true, hasAppSecret: true, lastReceivedAt: null, accessTokenExpiresAt: null, credentialRefusedAt: null,
});
const event = (patch: Partial<InboundConversationMessage> = {}): InboundConversationMessage => ({
  kind: 'message', lineId: '111', externalId: 'x', address: { userId: 'u', phone: null }, contactName: 'Ana', sentAt: NOW, text: 'oi',
  media: null, replyToExternalId: null, choice: null, unsupported: null, ...patch,
});

describe('a porta do provedor', () => {
  const setup = (events: ConversationEvent[], { active = true, channels = [channelOf('c1', '111'), channelOf('c2', '222'), channelOf('off', '333', false)] } = {}) => {
    const enqueue = vi.fn(async () => undefined);
    const onDiscard = vi.fn();
    const useCase = makeReceiveConversationEventsUseCase({
      channels: {
        get: async (_tenant: string, id: string) => channels.find((one) => one.id === id) ?? null,
        list: async () => channels,
        secrets: async () => ({ accessToken: 't', appSecret: 'segredo' }),
      } as unknown as IConversationChannelRepository,
      conversations: { enqueue },
      transport: { parse: () => events } as unknown as IConversationTransport,
      isActive: async () => active,
      onDiscard,
      now: () => NOW,
    });
    const rawBody = Buffer.from('{}');
    const signature = `sha256=${createHmac('sha256', 'segredo').update(rawBody).digest('hex')}`;
    return { enqueue, onDiscard, useCase, input: { tenantId: 't', channelId: 'c1', signature, rawBody } };
  };

  it('a validação devolve o desafio só com a senha certa', async () => {
    const { useCase } = setup([]);
    expect(await useCase.validate('t', 'c1', 'senha', '42')).toBe('42');
    expect(await useCase.validate('t', 'c1', 'outra', '42')).toBeNull();
    expect(await useCase.validate('t', 'nenhum', 'senha', '42')).toBeNull();
  });
  it('assinatura errada e canal inexistente respondem igual, e nada é guardado', async () => {
    const { useCase, input, enqueue } = setup([event()]);
    for (const bad of [{ ...input, signature: '' }, { ...input, signature: `sha256=${'0'.repeat(64)}` }, { ...input, channelId: 'nenhum' }]) {
      expect(await useCase.execute(bad)).toEqual({ accepted: false, reason: 'unauthorized' });
    }
    expect(enqueue).not.toHaveBeenCalled();
  });
  it('cada linha vai para o canal dela; a desligada e a desconhecida são descartadas', async () => {
    const { useCase, input, enqueue, onDiscard } = setup([event(), event({ lineId: '222' }), event({ lineId: '333' }), event({ lineId: '999' })]);
    expect(await useCase.execute(input)).toEqual({ accepted: true, queued: 2 });
    expect(enqueue).toHaveBeenCalledWith([expect.objectContaining({ channelId: 'c1' }), expect.objectContaining({ channelId: 'c2' })], NOW);
    expect(onDiscard.mock.calls.map(([one]) => one)).toEqual([
      { tenantId: 't', channelId: 'c1', reason: 'channel-off', lines: ['333'] },
      { tenantId: 't', channelId: 'c1', reason: 'unknown-line', lines: ['999'] },
    ]);
  });
  it('suspenso ou com a extensão desligada, responde e não guarda', async () => {
    const { useCase, input, enqueue, onDiscard } = setup([event()], { active: false });
    expect(await useCase.execute(input)).toEqual({ accepted: true, queued: 0 });
    expect(enqueue).not.toHaveBeenCalled();
    expect(onDiscard).toHaveBeenCalledWith({ tenantId: 't', channelId: 'c1', reason: 'inactive', lines: [] });
  });
  it('a entrega sem nada a guardar diz isso; a que foi guardada não diz nada', async () => {
    const empty = setup([]);
    await empty.useCase.execute(empty.input);
    expect(empty.onDiscard).toHaveBeenCalledWith(expect.objectContaining({ reason: 'nothing-to-record' }));
    const kept = setup([event()]);
    await kept.useCase.execute(kept.input);
    expect(kept.onDiscard).not.toHaveBeenCalled();
  });
});

describe('o processamento', () => {
  const media: ConversationMedia = { kind: 'image', name: '', contentType: 'image/png', size: 0, state: 'pending', storagePath: null };
  const setup = ({ record = {}, thread = {}, notice = '', download = vi.fn(async () => ({ state: 'stored', data: Buffer.from('abc'), contentType: 'image/png' })) }: {
    record?: Partial<InboundRecord>; thread?: Partial<ConversationThread>; notice?: string; download?: ReturnType<typeof vi.fn>;
  } = {}) => {
    const inbound = {
      outcome: 'created', ref: 'r1', contact: { id: 'p1', firstRef: 'r0', address: { userId: 'u', phone: null } },
      message: { id: 'r1', media }, thread: { id: 'th', channelId: 'c1', unreadSinceRef: 'r1', firstRef: 'r0', continuationOf: null, ...thread }, ...record,
    } as InboundRecord;
    const seen = new Set<string>();
    const conversations = {
      recordInbound: vi.fn(async () => inbound),
      setMedia: vi.fn(async () => undefined),
      applyStatus: vi.fn(async () => 'unknown' as const),
      settleOutgoing: vi.fn(async () => undefined),
      appendOutgoing: vi.fn(async (_tenant: string, _thread: string, { id }: { id: string }) => {
        const created = !seen.has(id);
        seen.add(id);
        return { ok: true, created, thread: inbound.thread, contact: inbound.contact, message: {} };
      }),
    };
    const send = vi.fn(async () => ({ externalId: 'o' }));
    const notifyTeam = vi.fn(async () => undefined);
    const markCredentialRefused = vi.fn(async () => undefined);
    const readInbound = vi.fn<ConversationIdentityUseCase['readInbound']>(async (_tenant, _channel, received) => ({ event: received, outcome: null }));
    const useCase = makeProcessConversationEventUseCase({
      channels: { get: async () => channelOf('c1', '111'), secrets: async () => ({ accessToken: 't', appSecret: 's' }), touchReceived: async () => undefined, markCredentialRefused } as unknown as IConversationChannelRepository,
      conversations: conversations as unknown as IConversationRepository,
      transport: { send, download } as unknown as IConversationTransport,
      media: { save: async () => ({ storagePath: 'p', contentType: 'image/png' }), remove: async () => undefined },
      policy: async () => ({ continueWithinMs: 1, retentionMs: 1, firstContactNotice: notice, identity: { validForMs: 1, methods: [] } }),
      identity: { readInbound },
      texts: async () => ({ question: 'mesmo?', continueLabel: 'sim', newLabel: 'não', code: { confirmed: 'ok', wrong: 'não confere', expired: 'venceu' } }),
      notifyTeam, warn: () => undefined, now: () => NOW,
    });
    const run = (one: ConversationEvent, lastAttempt = false, receivedAt = NOW) => useCase.execute({ tenantId: 't', channelId: 'c1', event: one, receivedAt, lastAttempt });
    return { conversations, send, notifyTeam, markCredentialRefused, readInbound, run };
  };

  it('avisa a equipe só na mensagem que abre a contagem de não lidas', async () => {
    const opens = setup();
    await opens.run(event());
    expect(opens.notifyTeam).toHaveBeenCalledTimes(1);
    const next = setup({ thread: { unreadSinceRef: 'outra' } });
    await next.run(event());
    expect(next.notifyTeam).not.toHaveBeenCalled();
  });
  it('a pergunta e o aviso saem uma vez, mesmo com o evento reentregue', async () => {
    const { run, send } = setup({ notice: 'privacidade', thread: { firstRef: 'r1', continuationOf: 'antiga' }, record: { contact: { id: 'p1', firstRef: 'r1', address: { userId: 'u', phone: null } } as InboundRecord['contact'] } });
    await run(event());
    await run(event());
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(expect.anything(), expect.anything(), { text: 'privacidade' });
    expect(send).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      text: 'mesmo?', buttons: [{ id: 'thread:continue:th', label: 'sim' }, { id: 'thread:new:th', label: 'não' }],
    });
  });
  it('o código é gravado já mascarado, e a resposta a ele sai uma vez', async () => {
    const { run, send, conversations, readInbound } = setup();
    readInbound.mockImplementation(async (_tenant, _channel, received) => ({ event: { ...received, text: '••••••' }, outcome: 'wrong' }));
    await run(event({ text: '123456' }));
    await run(event({ text: '123456' }));
    expect(conversations.recordInbound).toHaveBeenCalledWith('t', expect.anything(), expect.objectContaining({ text: '••••••' }), expect.anything());
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.anything(), expect.anything(), { text: 'não confere' });
  });
  it('o download que falha pede reentrega, e na última tentativa é dado por perdido', async () => {
    const download = vi.fn(async () => { throw new Error('500'); });
    const { run, conversations } = setup({ download });
    const image = event({ media: { kind: 'image', externalId: 'm', name: '', contentType: 'image/png' } });
    await expect(run(image)).rejects.toThrow('500');
    expect(conversations.setMedia).not.toHaveBeenCalled();
    await run(image, true);
    expect(conversations.setMedia).toHaveBeenCalledWith('t', 'r1', { ...media, state: 'unavailable' });
  });
  it('o token recusado fica marcado no canal; a instabilidade do provedor, não', async () => {
    const image = event({ media: { kind: 'image', externalId: 'm', name: '', contentType: 'image/png' } });
    const refused = setup({ download: vi.fn(async () => { throw new ConversationTransportError('401', true); }) });
    refused.markCredentialRefused.mockRejectedValueOnce(new Error('banco fora'));
    await expect(refused.run(image)).rejects.toThrow('401');
    expect(refused.markCredentialRefused).toHaveBeenCalledWith('t', 'c1', 't', NOW);
    const unstable = setup({ download: vi.fn(async () => { throw new ConversationTransportError('500'); }) });
    await expect(unstable.run(image)).rejects.toThrow('500');
    expect(unstable.markCredentialRefused).not.toHaveBeenCalled();
  });
  it('o aviso de entrega que chega antes do envio é tentado de novo, mas não para sempre', async () => {
    const status: ConversationEvent = { kind: 'status', lineId: '111', externalId: 'o', status: 'read', sentAt: NOW, error: null };
    const { run } = setup();
    await expect(run(status)).rejects.toThrow('not recorded yet');
    await expect(run(status, false, NOW - 120_000)).resolves.toBeUndefined();
  });
});

describe('o teste do canal', () => {
  const setup = (verify: () => Promise<unknown>) => {
    const markVerified = vi.fn(async () => undefined);
    const markCredentialRefused = vi.fn(async () => undefined);
    const useCase = makeManageConversationChannelsUseCase({
      channels: {
        get: async () => channelOf('c1', '111'), list: async () => [channelOf('c1', '111')],
        secrets: async () => ({ accessToken: 'tok', appSecret: 's' }), markVerified, markCredentialRefused,
      } as unknown as IConversationChannelRepository,
      transport: { verify } as unknown as IConversationTransport,
      webhookUrl: () => 'url', audit: async () => undefined, warn: () => undefined, now: () => NOW,
    });
    return { useCase, markVerified, markCredentialRefused };
  };

  it('guarda o vencimento e devolve a situação da ligação com o aplicativo', async () => {
    const { useCase, markVerified } = setup(async () => ({ displayPhone: '+1', accessTokenExpiresAt: 5, link: 'created' }));
    expect(await useCase.test('t', 'c1')).toEqual({ ok: true, displayPhone: '+1', error: null, link: 'created' });
    expect(markVerified).toHaveBeenCalledWith('t', 'c1', { displayPhone: '+1', accessTokenExpiresAt: 5 });
  });
  it('a credencial recusada reprova o teste e fica marcada', async () => {
    const { useCase, markVerified, markCredentialRefused } = setup(async () => { throw new ConversationTransportError('190: expired', true); });
    expect(await useCase.test('t', 'c1')).toEqual({ ok: false, displayPhone: null, error: '190: expired', link: null });
    expect(markCredentialRefused).toHaveBeenCalledWith('t', 'c1', 'tok', NOW);
    expect(markVerified).not.toHaveBeenCalled();
  });
  it('a lista não leva o escritório nem segredo nenhum', async () => {
    const [view] = await setup(async () => ({})).useCase.list('t');
    expect(Object.keys(view).sort()).toEqual([
      'accessTokenExpiresAt', 'accountId', 'credentialRefusedAt', 'displayPhone', 'enabled', 'hasAccessToken', 'hasAppSecret', 'id',
      'lastReceivedAt', 'name', 'phoneNumberId', 'transport', 'verifyToken', 'webhookUrl',
    ]);
  });
});

describe('a retenção', () => {
  it('usa o prazo de cada escritório, pula o excluído e não para na falha de um', async () => {
    const purge = vi.fn(async (tenant: string) => { if (tenant === 'quebrado') throw new Error('x'); return 0; });
    await makeSweepConversationsUseCase({
      channels: { tenantIds: async () => ['excluido', 'quebrado', 'bom'] },
      conversations: { purgeThreadsBefore: purge, purgeEventsBefore: async () => 0 },
      policy: async () => ({ continueWithinMs: 0, retentionMs: 1000, firstContactNotice: '', identity: { validForMs: 1, methods: [] } }),
      isGone: async (tenant) => tenant === 'excluido', warn: () => undefined, now: () => NOW,
    }).execute(60_000);
    expect(purge.mock.calls.map(([tenant]) => tenant)).toEqual(['quebrado', 'bom']);
    expect(purge).toHaveBeenCalledWith('bom', NOW - 1000, 20);
  });
});
