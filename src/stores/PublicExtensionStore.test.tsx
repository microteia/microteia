// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** O marketplace é global e cresce com a plataforma: cada assinatura só começa quando alguém a mostra (#156). */

const subscribe = vi.fn((onNext: (list: unknown[]) => void) => { onNext([]); return () => undefined; });
const subscribeStats = vi.fn(() => () => undefined);
const subscribeVerifiedPublishers = vi.fn(() => () => undefined);

const di = {
  publicExtensionRepository: { subscribe },
  extensionReputationRepository: { subscribeStats, subscribeVerifiedPublishers },
};
vi.mock('../infrastructure/di/useDI', () => ({ useDI: () => di }));
vi.mock('./useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));

const { PublicExtensionStoreProvider } = await import('./PublicExtensionStore');
const { usePublicExtensions } = await import('./usePublicExtensions');

const wrapper = ({ children }: { children: ReactNode }) => (
  <PublicExtensionStoreProvider>{children}</PublicExtensionStoreProvider>
);

beforeEach(() => vi.clearAllMocks());

describe('PublicExtensionStore — assinatura sob demanda', () => {
  it('sem ninguém mostrando o marketplace, nada é lido', () => {
    renderHook(() => null, { wrapper });
    renderHook(() => usePublicExtensions({ catalog: false }), { wrapper });
    expect(subscribe).not.toHaveBeenCalled();
    expect(subscribeStats).not.toHaveBeenCalled();
    expect(subscribeVerifiedPublishers).not.toHaveBeenCalled();
  });

  it('o selo de atualização lê a lista, e não as avaliações', () => {
    const { result } = renderHook(() => usePublicExtensions(), { wrapper });
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
    expect(subscribeStats).not.toHaveBeenCalled();
  });

  it('a página de Extensões lê as duas, e tirar o pedido não derruba a assinatura', () => {
    const { rerender } = renderHook((need: { reputation: boolean }) => usePublicExtensions(need), {
      wrapper, initialProps: { reputation: true },
    });
    rerender({ reputation: false });
    rerender({ reputation: true });
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribeStats).toHaveBeenCalledTimes(1);
    expect(subscribeVerifiedPublishers).toHaveBeenCalledTimes(1);
  });
});
