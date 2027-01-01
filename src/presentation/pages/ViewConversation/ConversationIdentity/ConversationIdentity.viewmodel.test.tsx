// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationIdentityView } from '../../../../domain/schema/conversation/conversation';
import { useConversationIdentityViewModel } from './ConversationIdentity.viewmodel';

const service = vi.hoisted(() => ({
  identity: vi.fn<() => Promise<unknown>>(),
  askIdentity: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}));
const notify = vi.hoisted(() => vi.fn());
const stable = vi.hoisted(() => ({
  di: {} as object, tenant: { currentTenant: { id: 't1' } }, t: (key: string) => key, label: (value: string) => value, format: { formatDate: () => 'dia' },
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => Object.assign(stable.di, { conversationService: service }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => stable.tenant }));
vi.mock('../../../../stores/useNotification', () => ({ useNotification: () => ({ notify }) }));
vi.mock('../../../shared/i18n/useT', () => ({ useT: () => stable.t, useLabel: () => stable.label, useLocaleFormat: () => stable.format }));

const unverified: ConversationIdentityView = { verified: null, methods: ['portal-link', 'code'] };
const verified: ConversationIdentityView = { ...unverified, verified: { name: 'Ana', method: 'code', expiresAt: 1 } };
const open = async (canAsk = true) => {
  const hook = renderHook((props: { revision: string }) => useConversationIdentityViewModel({ threadId: 'th', canAsk, ...props }), { initialProps: { revision: 'a' } });
  await act(async () => undefined);
  return hook;
};
beforeEach(() => { vi.clearAllMocks(); service.identity.mockResolvedValue(unverified); });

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
});
