// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationIdentityView } from '../../../../domain/schema/conversation/conversation';
import { useConversationIdentityViewModel } from './ConversationIdentity.viewmodel';

const service = vi.hoisted(() => ({
  identity: vi.fn<() => Promise<unknown>>(),
  identityRecords: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
  inviteAndAsk: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  askIdentity: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}));
const notify = vi.hoisted(() => vi.fn());
const access = vi.hoisted(() => ({ can: true }));
const stable = vi.hoisted(() => ({
  di: {} as object, tenant: { currentTenant: { id: 't1' } }, t: (key: string) => key, label: (value: string) => value, format: { formatDate: () => 'dia' },
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => Object.assign(stable.di, { conversationService: service }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => stable.tenant }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => access.can }) }));
vi.mock('../../../../stores/useNotification', () => ({ useNotification: () => ({ notify }) }));
vi.mock('../../../shared/i18n/useT', () => ({ useT: () => stable.t, useLabel: () => stable.label, useLocaleFormat: () => stable.format }));

const unverified: ConversationIdentityView = { verified: null, methods: ['portal-link', 'code'] };
const verified: ConversationIdentityView = { ...unverified, verified: { name: 'Ana', method: 'code', expiresAt: 1 } };
const open = async (canAsk = true) => {
  const hook = renderHook((props: { revision: string }) => useConversationIdentityViewModel({ threadId: 'th', canAsk, ...props }), { initialProps: { revision: 'a' } });
  await act(async () => undefined);
  return hook;
};
beforeEach(() => { vi.clearAllMocks(); access.can = true; service.identityRecords.mockResolvedValue([]); service.identity.mockResolvedValue(unverified); });

describe('a identidade na conversa', () => {
  it('a confirmação aparece na mensagem seguinte, e some o pedido', async () => {
    const { result, rerender } = await open();
    expect(result.current).toMatchObject({ badge: { verified: false }, offersAsk: true });
    service.identity.mockResolvedValue(verified);
    rerender({ revision: 'b' });
    await waitFor(() => expect(result.current.badge?.verified).toBe(true));
    expect(result.current.offersAsk).toBe(false);
  });
  it('sem resposta do servidor, a tela não afirma nada', async () => {
    service.identity.mockRejectedValue(new Error('rede'));
    expect((await open()).result.current).toMatchObject({ badge: null, offersAsk: false });
  });
  it('quem não pode pedir vê a situação, sem o botão', async () => {
    expect((await open(false)).result.current).toMatchObject({ badge: { verified: false }, offersAsk: false });
  });
  it('só lista os métodos ligados', async () => {
    service.identity.mockResolvedValue({ verified: null, methods: ['code'] });
    expect((await open()).result.current.options.map((one) => one.method)).toEqual(['code']);
  });
  it('a falha de rede repete o mesmo pedido; depois da recusa, é outro', async () => {
    const { result } = await open();
    const ask = async () => { await act(async () => { result.current.ask('code'); }); };
    service.askIdentity.mockRejectedValueOnce(new Error('internal')).mockRejectedValueOnce(new Error('@core.conversations/refused.identity-limit'));
    await ask();
    await ask();
    await ask();
    const ids = service.askIdentity.mock.calls.map((call) => call[2]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });
  it('a mensagem que o provedor recusou não é dada por enviada', async () => {
    const { result } = await open();
    service.askIdentity.mockResolvedValueOnce(false);
    await act(async () => { result.current.ask('portal-link'); });
    expect(notify).toHaveBeenCalledWith('compose.not-delivered', 'error');
  });
  it('quem pode convidar vê os cadastros do número, e convida só quem dá', async () => {
    const record = { collection: 'clientes', recordId: 'a', screen: 'Cliente', title: 'Ana', email: 'ana@x.com', access: 'invitable' };
    service.identityRecords.mockResolvedValue([record, { ...record, recordId: 'b', access: 'guest' }]);
    const { result } = await open();
    expect(service.identityRecords).not.toHaveBeenCalled();
    await act(async () => { result.current.openAsk(); });
    expect(result.current.records?.items.map((one) => [one.title, one.hint, one.invite !== null])).toEqual([
      ['Ana · Cliente', 'identity.records.invitable', true], ['Ana · Cliente', 'identity.records.guest', false],
    ]);
    await act(async () => { result.current.records?.items[0].invite?.(); });
    expect(service.inviteAndAsk).toHaveBeenCalledWith('t1', 'th', expect.any(String), expect.objectContaining({ collection: 'clientes', recordId: 'a' }));
    expect(notify).toHaveBeenCalledWith('identity.invite.sent', 'success');
    expect(result.current.asking).toBe(false);
  });
  it('sem cadastro, a tela diz; sem a permissão, nem pergunta', async () => {
    const { result } = await open();
    await act(async () => { result.current.openAsk(); });
    expect(result.current.records?.message).toBe('identity.records.none');
    access.can = false;
    service.identityRecords.mockClear();
    const other = await open();
    await act(async () => { other.result.current.openAsk(); });
    expect(service.identityRecords).not.toHaveBeenCalled();
    expect(other.result.current).toMatchObject({ asking: true, records: null });
  });
});
