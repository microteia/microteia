// @vitest-environment jsdom
import type React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePortalConversationLinkViewModel } from './PortalConversationLink.viewmodel';

const LINK = { contactId: 'c1', contactName: 'Ana', contactPhone: '+55**4567', channelName: 'Principal', expiresAt: 1 };
const service = vi.hoisted(() => ({
  previewLink: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  confirmLink: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  myIdentityLinks: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  removeMyIdentityLink: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
}));
const stable = vi.hoisted(() => ({
  di: {} as object, auth: { user: { email: 'ana@x.com' } }, portal: { selectTenant: vi.fn() },
  t: (key: string) => key, label: (value: string) => `texto de ${value}`, format: { formatDate: () => 'dia' },
}));
vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => Object.assign(stable.di, { conversationService: service }) }));
vi.mock('../../../stores/useAuth', () => ({ useAuth: () => stable.auth }));
vi.mock('../../../stores/usePortal', () => ({ usePortal: () => stable.portal }));
vi.mock('../../shared/i18n/useT', () => ({ useT: () => stable.t, useLabel: () => stable.label, useLocaleFormat: () => stable.format }));

const open = async (search = '') => {
  const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <MemoryRouter initialEntries={[`/portal/t1/conversation-link${search}`]}>
      <Routes><Route path="/portal/:tenantId/conversation-link" element={children} /></Routes>
    </MemoryRouter>
  );
  const hook = renderHook(() => ({ vm: usePortalConversationLinkViewModel(), search: useLocation().search }), { wrapper });
  await act(async () => undefined);
  return hook.result;
};
beforeEach(() => {
  vi.clearAllMocks();
  service.previewLink.mockResolvedValue({ contactName: 'Ana', contactPhone: '+55**4567', channelName: 'Principal' });
  service.myIdentityLinks.mockResolvedValue([LINK]);
});

describe('a confirmação pelo portal', () => {
  it('abrir o link só mostra de quem é; confirmar é um clique, e o token sai do endereço', async () => {
    const page = await open('?token=abc');
    expect(page.current.vm.pending?.contactPhone).toBe('+55**4567');
    expect(service.confirmLink).not.toHaveBeenCalled();
    await act(async () => page.current.vm.confirm());
    expect(service.confirmLink).toHaveBeenCalledWith('t1', 'abc');
    await waitFor(() => expect(page.current.vm.rows).toHaveLength(1));
    expect(page.current).toMatchObject({ search: '', vm: { notice: 'portal.conversations.confirmed', pending: null } });
  });
  it('"não é meu" não confirma nada', async () => {
    const page = await open('?token=abc');
    await act(async () => page.current.vm.decline());
    expect(service.confirmLink).not.toHaveBeenCalled();
    expect(page.current.search).toBe('');
  });
  it('a recusa diz o motivo; a falha sem motivo, que não deu para carregar', async () => {
    service.previewLink.mockRejectedValueOnce(new Error('@core.tenant/portal.conversations.refused.expired'));
    expect((await open('?token=abc')).current.vm).toMatchObject({ loading: false, error: 'texto de @core.tenant/portal.conversations.refused.expired' });
    service.myIdentityLinks.mockRejectedValueOnce(new Error('internal'));
    expect((await open()).current.vm.error).toBe('portal.conversations.load-failed');
  });
  it('remover tira da lista só depois que o servidor removeu', async () => {
    const page = await open();
    act(() => page.current.vm.requestRemove(page.current.vm.rows![0]));
    service.removeMyIdentityLink.mockRejectedValueOnce(new Error('x'));
    await act(async () => page.current.vm.confirmRemove());
    expect(page.current.vm.rows).toHaveLength(1);
    act(() => page.current.vm.requestRemove(page.current.vm.rows![0]));
    await act(async () => page.current.vm.confirmRemove());
    expect(page.current.vm.rows).toHaveLength(0);
  });
});
