// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { MobileWorkspaceProvider } from './MobileWorkspaceContext';
import { WorkspaceContext, useWorkspace } from './useWorkspace';
import type { WorkspaceContextValue } from './useWorkspace';
import { useWorkspaceDevice } from './useWorkspaceDevice';

/** O espaço de trabalho no celular: abrir aba é navegar, e fora de `/m` nada muda. */

const desktop = { openTab: vi.fn(), activePanelId: 'desktop', panels: {} } as unknown as WorkspaceContextValue;

const at = (path: string) => renderHook(
  () => ({ workspace: useWorkspace(), device: useWorkspaceDevice(), location: useLocation(), navigate: useNavigate() }),
  {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[path]}>
        <WorkspaceContext.Provider value={desktop}>
          <MobileWorkspaceProvider>{children}</MobileWorkspaceProvider>
        </WorkspaceContext.Provider>
      </MemoryRouter>
    ),
  },
);

const openKeys = (result: ReturnType<typeof at>['result']) => {
  const { panels, activePanelId } = result.current.workspace;
  return panels[activePanelId].tabKeys;
};

describe('MobileWorkspaceProvider', () => {
  it('fora de `/m`, repassa o espaço de trabalho do computador', () => {
    const { result } = at('/app');
    expect(result.current.workspace).toBe(desktop);
    expect(result.current.device).toBe('desktop');
  });

  it('abrir uma aba navega, e a anterior segue montada por baixo', () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('lista'));
    act(() => result.current.workspace.openTab('registro:1'));
    expect(result.current.device).toBe('phone');
    expect(result.current.location.pathname).toBe('/m/t/registro%3A1');
    expect(openKeys(result)).toEqual(['lista', 'registro:1']);
    expect(desktop.openTab).not.toHaveBeenCalled();
  });

  it('o voltar do aparelho devolve a tela de antes', () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('lista'));
    act(() => result.current.workspace.openTab('registro:1'));
    act(() => { void result.current.navigate(-1); });
    expect(openKeys(result)).toEqual(['lista']);
  });

  it('um painel cobre a tela sem fechá-la: ela segue na pilha, e nenhuma está ativa (#160)', () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('lista'));
    act(() => result.current.workspace.openTab('registro:1'));
    const { state } = result.current.location;
    act(() => { void result.current.navigate('/m/p/assistant', { state }); });
    expect(openKeys(result)).toEqual(['lista', 'registro:1']);
    expect(result.current.workspace.panels[result.current.workspace.activePanelId].activeTabKey).toBeNull();
    // O link da resposta abre por cima, e o que estava embaixo continua lá.
    act(() => result.current.workspace.openTab('registro:2'));
    expect(openKeys(result)).toEqual(['lista', 'registro:1', 'registro:2']);
  });

  it('fechar a aba aberta por um link leva ao menu, e não para fora do app', async () => {
    const { result } = at('/m/t/registro%3A1');
    await act(async () => result.current.workspace.closeTab('registro:1', 'phone'));
    expect(result.current.location.pathname).toBe('/m');
  });

  it('abrir outra e fechar a atual no mesmo gesto fica na que abriu', () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('a'));
    act(() => {
      result.current.workspace.openTab('b');
      result.current.workspace.closeTab('a', 'phone');
    });
    expect(result.current.location.pathname).toBe('/m/t/b');
  });

  it('fechar a atual e abrir outra no mesmo gesto troca uma pela outra no histórico (#165)', async () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('lista'));
    act(() => result.current.workspace.openTab('novo'));
    await act(async () => {
      result.current.workspace.closeTab('novo', 'phone');
      result.current.workspace.openTab('registro:1');
    });
    expect(result.current.location.pathname).toBe('/m/t/registro%3A1');
    expect(openKeys(result)).toEqual(['lista', 'registro:1']);
    await act(async () => { void result.current.navigate(-1); });
    expect(result.current.location.pathname).toBe('/m/t/lista');
  });

  it('se a outra é a tela de baixo — o pai que abriu o formulário —, só volta a ela (#165)', async () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('lista'));
    act(() => result.current.workspace.openTab('pai'));
    act(() => result.current.workspace.openTab('novo-filho'));
    await act(async () => {
      result.current.workspace.closeTab('novo-filho', 'phone');
      result.current.workspace.openTab('pai');
    });
    expect(result.current.location.pathname).toBe('/m/t/pai');
    expect(openKeys(result)).toEqual(['lista', 'pai']);
    await act(async () => { void result.current.navigate(-1); });
    expect(result.current.location.pathname).toBe('/m/t/lista');
  });

  it('fechar sozinho ainda volta uma tela', async () => {
    const { result } = at('/m');
    act(() => result.current.workspace.openTab('lista'));
    act(() => result.current.workspace.openTab('registro:1'));
    await act(async () => result.current.workspace.closeTab('registro:1', 'phone'));
    expect(result.current.location.pathname).toBe('/m/t/lista');
  });
});
