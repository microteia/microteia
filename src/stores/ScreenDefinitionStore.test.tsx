// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ScreenDefinitionStoreProvider } from './ScreenDefinitionStore';
import { useScreenDefinitions } from './useScreenDefinitions';

const state = vi.hoisted(() => ({ tenant: { id: 't1' }, pending: [] as ((list: unknown[]) => void)[] }));
const di = vi.hoisted(() => ({
  screenDefinitionRepository: { getAll: () => new Promise((resolve) => { state.pending.push(resolve); }) },
  recordRepository: {},
}));
vi.mock('./useTenant', () => ({ useTenant: () => ({ currentTenant: state.tenant }) }));
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, effectiveName: 'Pessoa' }) }));
vi.mock('../infrastructure/di/useDI', () => ({ useDI: () => di }));
vi.mock('../domain/usecases/screendefinitions/GetScreenDefinitionsUseCase', () => ({
  makeGetScreenDefinitionsUseCase: (repo: { getAll: () => Promise<unknown[]> }) => ({ execute: () => repo.getAll() }),
}));

const SCREEN = { id: 'pedidos', enabled: true, origin: 'custom', sidebarOrder: 1, fields: [] };
const answer = async () => { await act(async () => { state.pending.splice(0).forEach((resolve) => resolve([SCREEN])); }); };
const mount = () => renderHook(() => useScreenDefinitions(), {
  wrapper: ({ children }: { children: ReactNode }) => <ScreenDefinitionStoreProvider>{children}</ScreenDefinitionStoreProvider>,
});

describe('releitura das telas do escritório', () => {
  beforeEach(() => { state.tenant = { id: 't1' }; state.pending = []; });

  it('voltar ao app relê as telas sem dizer que está carregando: quem espera por isso desmontaria a tela', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.isLoading).toBe(true));
    await answer();
    expect(result.current).toMatchObject({ isLoading: false, isLoaded: true });

    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(state.pending).toHaveLength(1);
    expect(result.current).toMatchObject({ isLoading: false, isLoaded: true });
    expect(result.current.definitions).toHaveLength(1);
    await answer();
    expect(result.current.isLoading).toBe(false);
  });

  it('trocar de escritório volta a carregar', async () => {
    const { result, rerender } = mount();
    await answer();
    state.tenant = { id: 't2' };
    rerender();
    await waitFor(() => expect(result.current).toMatchObject({ isLoading: true, isLoaded: false }));
  });
});
