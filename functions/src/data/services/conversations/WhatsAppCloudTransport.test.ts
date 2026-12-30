import { describe, expect, it, vi } from 'vitest';
import { WhatsAppCloudTransport } from './WhatsAppCloudTransport';

const credential = { lineId: '111', accessToken: 'tok' };
const envelope = (value: object) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '111' }, ...value } }] }],
});
const contacts = [{ profile: { name: 'Ana' }, wa_id: '5571999990000', user_id: 'BR.1' }];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('parse', () => {
  const parse = (value: object) => new WhatsAppCloudTransport().parse(envelope(value));

  it('texto, com o nome e o endereço de quem escreveu', () => {
    const [event] = parse({ contacts, messages: [{ from: '5571999990000', from_user_id: 'BR.1', id: 'wamid.1', timestamp: '1700000000', type: 'text', text: { body: 'oi' } }] });
    expect(event).toMatchObject({
      kind: 'message', lineId: '111', externalId: 'wamid.1', contactName: 'Ana', sentAt: 1_700_000_000_000, text: 'oi',
      address: { userId: 'BR.1', phone: '+5571999990000' }, media: null, unsupported: null, choice: null,
    });
  });
  it('quem esconde o telefone continua sendo alguém', () => {
    const [event] = parse({ contacts: [{ profile: { username: 'ana' }, user_id: 'BR.2' }], messages: [{ from_user_id: 'BR.2', id: 'w', timestamp: '1', type: 'text', text: { body: 'x' } }] });
    expect(event).toMatchObject({ address: { userId: 'BR.2', phone: null }, contactName: 'ana' });
  });
  it('mídia com legenda, botão tocado e resposta citando', () => {
    const [image, button] = parse({ contacts, messages: [
      { from: '5571999990000', id: 'a', timestamp: '1', type: 'image', image: { id: 'm1', caption: 'foto', mime_type: 'image/jpeg' } },
      { from: '5571999990000', id: 'b', timestamp: '2', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'thread:new:x', title: 'Outro' } }, context: { id: 'q' } },
    ] });
    expect(image).toMatchObject({ text: 'foto', media: { kind: 'image', externalId: 'm1', contentType: 'image/jpeg' } });
    expect(button).toMatchObject({ text: 'Outro', choice: 'thread:new:x', replyToExternalId: 'q' });
  });
  it('tipo desconhecido aparece como não suportado; reação não vira mensagem', () => {
    const events = parse({ contacts, messages: [
      { from: '5571999990000', id: 'a', timestamp: '1', type: 'order' },
      { from: '5571999990000', id: 'b', timestamp: '1', type: 'reaction', reaction: { emoji: 'x' } },
    ] });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ unsupported: 'order' });
  });
  it('falha de entrega leva o motivo', () => {
    const [event] = parse({ statuses: [{ id: 'w', status: 'failed', timestamp: '1', errors: [{ code: 131047, title: 'x', error_data: { details: 'Re-engagement message' } }] }] });
    expect(event).toMatchObject({ kind: 'status', status: 'failed', error: '131047: Re-engagement message' });
  });
  it('corpo estranho não derruba nada', () => {
    for (const body of [null, [], 'x', { entry: [{ changes: [{ field: 'messages' }] }] }, { entry: 1 }]) expect(new WhatsAppCloudTransport().parse(body)).toEqual([]);
  });
});

describe('send', () => {
  it('usa o telefone, ou o id de quem o esconde, e corta o botão no limite', async () => {
    const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => json({ messages: [{ id: 'wamid.9' }] }));
    const transport = new WhatsAppCloudTransport(fetcher);
    expect(await transport.send(credential, { userId: 'BR.1', phone: '+55' }, { text: 'oi' })).toEqual({ externalId: 'wamid.9' });
    await transport.send(credential, { userId: 'BR.1', phone: null }, { text: 'oi', buttons: [{ id: 'i', label: 'x'.repeat(30) }] });
    const bodies = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    expect(fetcher.mock.calls[0][0]).toBe('https://graph.facebook.com/v27.0/111/messages');
    expect(bodies[0]).toMatchObject({ to: '+55', type: 'text', text: { body: 'oi' } });
    expect(bodies[1]).toMatchObject({ recipient: 'BR.1', type: 'interactive' });
    expect(bodies[1]).not.toHaveProperty('to');
    expect(bodies[1].interactive.action.buttons[0].reply.title).toHaveLength(20);
  });
  it('a recusa traz a frase do provedor', async () => {
    const transport = new WhatsAppCloudTransport(async () => json({ error: { code: 190, message: 'Token expired' } }, 401));
    await expect(transport.send(credential, { userId: null, phone: '+55' }, { text: 'x' })).rejects.toThrow('190: Token expired');
  });
});

describe('verify', () => {
  const graph = (answers: Record<string, unknown>) => {
    const calls: string[] = [];
    const transport = new WhatsAppCloudTransport(async (url, init) => {
      const path = url.replace('https://graph.facebook.com/v27.0/', '').split('?')[0];
      calls.push(`${init.method} ${path}`);
      const answer = answers[`${init.method} ${path}`];
      return answer === undefined ? json({ error: { code: 200, message: 'no permission' } }, 403) : json(answer);
    });
    return { transport, calls };
  };
  const base = {
    'GET 111': { display_phone_number: '+1 555' },
    'GET debug_token': { data: { app_id: 'app', expires_at: 1_800_000_000, granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['70', '71'] }] } },
    'GET 70/phone_numbers': { data: [{ id: '999' }] },
    'GET 71/phone_numbers': { data: [{ id: '111' }] },
  };
  const subscribed = (...ids: string[]) => ({ data: ids.map((id) => ({ whatsapp_business_api_data: { id } })) });

  it('a conta que já manda os eventos ao aplicativo não é tocada', async () => {
    const { transport, calls } = graph({ ...base, 'GET 71/subscribed_apps': subscribed('outro', 'app') });
    expect(await transport.verify(credential, '')).toEqual({ displayPhone: '+1 555', accessTokenExpiresAt: 1_800_000_000_000, link: 'linked' });
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual([]);
  });
  it('a ligação que falta é criada, só na conta dona da linha', async () => {
    const { transport, calls } = graph({ ...base, 'GET 71/subscribed_apps': subscribed('outro'), 'POST 71/subscribed_apps': { success: true } });
    expect((await transport.verify(credential, '')).link).toBe('created');
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual(['POST 71/subscribed_apps']);
  });
  it('sem permissão para conferir, a linha continua valendo e o teste diz que não conferiu', async () => {
    expect(await graph({ 'GET 111': base['GET 111'] }).transport.verify(credential, '')).toEqual({ displayPhone: '+1 555', accessTokenExpiresAt: null, link: 'unchecked' });
    expect(await graph(base).transport.verify(credential, '')).toMatchObject({ accessTokenExpiresAt: 1_800_000_000_000, link: 'unchecked' });
  });
  it('o token de usuário do sistema não diz as contas: vale a do canal, e sem ela o teste a pede', async () => {
    const systemUser = { ...base, 'GET debug_token': { data: { app_id: 'app', expires_at: 0, granular_scopes: [{ scope: 'whatsapp_business_management' }] } } };
    expect((await graph(systemUser).transport.verify(credential, '')).link).toBe('account-needed');
    const { transport, calls } = graph({ ...systemUser, 'GET 71/subscribed_apps': subscribed(), 'POST 71/subscribed_apps': { success: true } });
    expect((await transport.verify(credential, '71')).link).toBe('created');
    expect(calls.filter((call) => call.startsWith('POST'))).toEqual(['POST 71/subscribed_apps']);
  });
  it('a conta informada que não é a da linha não é ligada', async () => {
    const { transport, calls } = graph({ ...base, 'GET 71/subscribed_apps': subscribed('app') });
    expect((await transport.verify(credential, '70')).link).toBe('unchecked');
    expect(calls.filter((call) => call.includes('subscribed_apps'))).toEqual([]);
  });
  it('zero é o token que não vence', async () => {
    const { transport } = graph({ ...base, 'GET debug_token': { data: { app_id: 'app', expires_at: 0 } } });
    expect((await transport.verify(credential, '')).accessTokenExpiresAt).toBeNull();
  });
  it('distingue o token recusado de qualquer outra recusa', async () => {
    const refusal = (status: number, code: number) => new WhatsAppCloudTransport(async () => json({ error: { code, message: 'x' } }, status)).verify(credential, '');
    await expect(refusal(400, 190)).rejects.toMatchObject({ isCredentialRefused: true });
    await expect(refusal(400, 100)).rejects.toMatchObject({ isCredentialRefused: false });
    await expect(new WhatsAppCloudTransport(async () => json({}, 401)).download(credential, 'm', 10)).rejects.toMatchObject({ isCredentialRefused: true });
  });
});

describe('download', () => {
  it('o token só vai para endereço da Meta', async () => {
    const fetcher = vi.fn(async () => json({ url: 'https://evil.example/fbsbx.com', file_size: 3 }));
    expect(await new WhatsAppCloudTransport(fetcher).download(credential, 'm', 10)).toEqual({ state: 'unavailable' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('acima do limite não é baixado; vencido é definitivo; instável pede outra tentativa', async () => {
    const big = vi.fn(async () => json({ url: 'https://lookaside.fbsbx.com/x', file_size: 11 }));
    expect(await new WhatsAppCloudTransport(big).download(credential, 'm', 10)).toEqual({ state: 'too-large' });
    expect(big).toHaveBeenCalledTimes(1);
    expect(await new WhatsAppCloudTransport(async () => json({}, 404)).download(credential, 'm', 10)).toEqual({ state: 'unavailable' });
    await expect(new WhatsAppCloudTransport(async () => json({}, 500)).download(credential, 'm', 10)).rejects.toThrow('500');
  });
  it('baixa em duas etapas', async () => {
    const transport = new WhatsAppCloudTransport(async (url) => (url.includes('graph')
      ? json({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/png', file_size: 3 })
      : new Response('abc')));
    expect(await transport.download(credential, 'm', 10)).toEqual({ state: 'stored', data: Buffer.from('abc'), contentType: 'image/png' });
  });
});
