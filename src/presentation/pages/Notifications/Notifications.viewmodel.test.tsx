// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationsViewModel } from './Notifications.viewmodel';

const state = vi.hoisted(() => ({
  subscribe: vi.fn(),
  canOffer: vi.fn(),
  enable: vi.fn(),
  status: vi.fn(),
}));

const SETTINGS = vi.hoisted(() => ({ tenant: {}, user: {} }));

// Estável como o contêiner real: um objeto novo a cada render recriaria os casos de uso e os efeitos.
const DI = vi.hoisted(() => ({
  notificationInboxRepository: {},
  devicePushService: {
    canOffer: (...args: unknown[]) => state.canOffer(...args),
    enable: (...args: unknown[]) => state.enable(...args),
    status: (...args: unknown[]) => state.status(...args),
    disable: () => Promise.resolve('available'),
  },
}));

vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => DI }));
vi.mock('../../../domain/usecases/notifications/SubscribeToFilteredNotificationsUseCase', () => ({
  makeSubscribeToFilteredNotificationsUseCase: () => ({ execute: state.subscribe }),
}));
vi.mock('../../../domain/usecases/notifications/SubscribeToUnreadNotificationsUseCase', () => ({
  makeSubscribeToUnreadNotificationsUseCase: () => ({ execute: () => () => undefined }),
}));
vi.mock('../../../stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../stores/useSettings', () => ({ useSettings: () => ({ values: SETTINGS, setValue: vi.fn() }) }));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify: vi.fn() }) }));
vi.mock('../../../stores/useLocale', () => ({ useOptionalLocale: () => ({ locale: 'en' }) }));
vi.mock('../../shared/i18n/useT', () => ({
  useT: () => (key: string) => key,
  useLabel: () => (value: string) => value,
  useLocaleFormat: () => ({ formatLongDate: () => '' }),
}));
vi.mock('../../shared/useOpenLink', () => ({ useOpenLink: () => vi.fn() }));
vi.mock('../../shared/extensions/usePointContributions', () => ({
  usePointContributions: () => [{ pluginId: 'com.x', metadata: { key: 'due', title: 'Due dates' } }],
}));

const render = () => renderHook(() => useNotificationsViewModel());

describe('página de avisos', () => {
  beforeEach(() => {
    localStorage.clear();
    state.subscribe.mockReset().mockReturnValue(() => undefined);
    state.canOffer.mockReset().mockResolvedValue(true);
    state.enable.mockReset().mockResolvedValue('enabled');
  });

  it('o seletor de tipo começa em todos, e "geral" filtra os avisos sem tipo (#166)', () => {
    const { result } = render();
    expect(result.current.typeValue).toBe('');
    expect(result.current.typeOptions.map((option) => option.label)).toEqual(['Due dates', 'notifications.page.category.none']);
    expect(state.subscribe).toHaveBeenLastCalledWith('t1', 'u1', { unreadOnly: false, category: null }, expect.any(Number), expect.any(Function), expect.any(Function));

    const untyped = result.current.typeOptions[1].value;
    act(() => result.current.setTypeValue(untyped));
    expect(result.current.typeValue).toBe(untyped);
    expect(state.subscribe).toHaveBeenLastCalledWith('t1', 'u1', { unreadOnly: false, category: '' }, expect.any(Number), expect.any(Function), expect.any(Function));

    const typed = result.current.typeOptions[0].value;
    act(() => result.current.setTypeValue(typed));
    expect(state.subscribe).toHaveBeenLastCalledWith('t1', 'u1', { unreadOnly: false, category: typed }, expect.any(Number), expect.any(Function), expect.any(Function));

    act(() => result.current.setTypeValue(''));
    expect(result.current.typeValue).toBe('');
  });

  it('convida a ativar o push enquanto o aparelho pode recebê-lo, e some ao ativar (#167)', async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.showPushOffer).toBe(true));
    expect(state.status).not.toHaveBeenCalled();

    act(() => result.current.enablePush());
    await waitFor(() => expect(result.current.showPushOffer).toBe(false));
    expect(state.enable).toHaveBeenCalledWith('u1');
  });

  it('dispensado, o convite não volta neste aparelho (#167)', async () => {
    const first = render();
    await waitFor(() => expect(first.result.current.showPushOffer).toBe(true));
    act(() => first.result.current.dismissPushOffer());
    expect(first.result.current.showPushOffer).toBe(false);
    first.unmount();

    state.canOffer.mockClear();
    const again = render();
    expect(again.result.current.showPushOffer).toBe(false);
    expect(state.canOffer).not.toHaveBeenCalled();
  });

  it('sem como receber, não há convite (#167)', async () => {
    state.canOffer.mockResolvedValue(false);
    const { result } = render();
    await waitFor(() => expect(state.canOffer).toHaveBeenCalled());
    expect(result.current.showPushOffer).toBe(false);
  });
});
