// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { InstalledExtension } from '../../../../../../domain/entities/InstalledExtension';
import { conversationsPlugin } from '../../../../../../plugins/marketplace/conversations';
import { usePortalConversationLinkListViewModel } from './PortalConversationLinkList.viewmodel';

const service = vi.hoisted(() => ({
  identityLinks: vi.fn<(tenantId: string) => Promise<unknown[]>>(),
  removeIdentityLink: vi.fn<(tenantId: string, contactId: string) => Promise<void>>(async () => undefined),
}));
const stable = vi.hoisted(() => ({
  di: {} as object, tenant: { currentTenant: { id: 't1' } }, extensions: { installed: [] as unknown[] },
  notification: { notify: vi.fn() }, t: (key: string) => key, format: { formatDate: () => 'dia' },
}));
vi.mock('../../../../../../infrastructure/di/useDI', () => ({ useDI: () => Object.assign(stable.di, { conversationService: service }) }));
vi.mock('../../../../../../stores/useTenant', () => ({ useTenant: () => stable.tenant }));
vi.mock('../../../../../../stores/useInstalledExtensions', () => ({ useInstalledExtensions: () => stable.extensions }));
vi.mock('../../../../../../stores/useNotification', () => ({ useNotification: () => stable.notification }));
vi.mock('../../../../../shared/i18n/useT', () => ({ useT: () => stable.t, useLocaleFormat: () => stable.format }));

const install = (active: boolean) => {
  const extension: Pick<InstalledExtension, 'active' | 'package'> = { active, package: conversationsPlugin };
  stable.extensions = { installed: [extension] };
};
const open = async () => {
  const { result } = renderHook(() => usePortalConversationLinkListViewModel());
  await act(async () => undefined);
  return result;
};
const link = (contactId: string, guestEmail: string) => ({ contactId, guestEmail, guestName: contactId, contactName: '', contactPhone: '', channelName: '', method: 'code', expiresAt: 1 });
beforeEach(() => {
  vi.clearAllMocks();
  service.identityLinks.mockResolvedValue([link('a', 'ana@x.com'), link('b', 'bruno@x.com')]);
});

it('com a extensão desligada não pergunta ao servidor: a function pode nem existir ali', async () => {
  install(false);
  expect((await open()).current.visible).toBe(false);
  expect(service.identityLinks).not.toHaveBeenCalled();
});

it('com ela ligada lista, busca pelo e-mail e remove', async () => {
  install(true);
  const vm = await open();
  expect(vm.current.rows.map((row) => row.id)).toEqual(['a', 'b']);
  act(() => vm.current.list.setSearch('BRU'));
  expect(vm.current.rows.map((row) => row.id)).toEqual(['b']);
  act(() => vm.current.requestRemove(vm.current.rows[0]));
  await act(async () => vm.current.confirmRemove());
  expect(service.removeIdentityLink).toHaveBeenCalledWith('t1', 'b');
  act(() => vm.current.list.setSearch(''));
  expect(vm.current.rows.map((row) => row.id)).toEqual(['a']);
});
