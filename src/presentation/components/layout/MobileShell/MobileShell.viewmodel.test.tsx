// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileWorkspaceProvider } from '../../../../stores/MobileWorkspaceContext';
import { WorkspaceContext, useWorkspace } from '../../../../stores/useWorkspace';
import type { WorkspaceContextValue } from '../../../../stores/useWorkspace';
import { WorkspaceDockProvider } from '../../../../stores/WorkspaceDockContext';
import type { SurfaceSlotDescriptor } from '../../../shared/settings/useSettingsCatalog';
import { useMobileShellViewModel } from './MobileShell.viewmodel';

const slot = (key: string, extra: Partial<SurfaceSlotDescriptor> = {}): SurfaceSlotDescriptor =>
  ({ surface: 'dock.right', key, title: `Painel ${key}`, pluginId: 'p', mobile: true, ...extra });
const state = vi.hoisted(() => ({ panels: [] as unknown[] }));
const TENANT = { initError: null, currentTenant: { id: 't1' } };
const SCREENS = [{ id: 'pedidos', titleSingular: 'Pedido', titlePlural: 'Pedidos', fields: [] }];
const NO_PAGES: never[] = [];

vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => TENANT }));
vi.mock('../../../../stores/useScreenDefinitions', () => ({ useScreenDefinitions: () => ({ dynamicScreens: SCREENS, isLoaded: true }) }));
vi.mock('../../../shared/useUiContributions', () => {
  const resolve = () => undefined;
  return { usePageContributions: () => NO_PAGES, useResolvePage: () => resolve };
});
vi.mock('../../../shared/useWorkspaceReady', () => ({ usePortalOnlyRedirect: () => undefined, useWorkspaceReady: () => true }));
vi.mock('../../../shared/useTenantLink', () => ({ useTenantLink: () => ({ linkTenant: null, switchingTenant: false }) }));
vi.mock('../../../shared/useUnreadNotifications', () => ({ useUnreadNotifications: () => ({ count: 0, label: '' }) }));
vi.mock('../../../shared/useDockPanels', () => ({ useDockPanels: () => state.panels }));

const desktop = { openTab: vi.fn(), activePanelId: 'desktop', panels: {} } as unknown as WorkspaceContextValue;
const at = (path: string) => renderHook(
  () => ({ vm: useMobileShellViewModel(), workspace: useWorkspace(), path: useLocation().pathname }),
  {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[path]}>
        <WorkspaceContext.Provider value={desktop}>
          <MobileWorkspaceProvider><WorkspaceDockProvider>{children}</WorkspaceDockProvider></MobileWorkspaceProvider>
        </WorkspaceContext.Provider>
      </MemoryRouter>
    ),
  },
).result;

describe('painel do dock no celular (#160)', () => {
  beforeEach(() => { state.panels = [slot('assistant', { shortTitle: 'Assistente' }), slot('notes'), slot('wide', { mobile: false })]; });

  it('o primeiro painel pronto fica no centro da barra, pelo título curto; o outro vai para "Mais"', () => {
    const result = at('/m');
    expect(result.current.vm.bar.map((item) => item.key)).toEqual(['menu', 'panel', 'more']);
    expect(result.current.vm.bar[1].label).toBe('Assistente');
    expect(result.current.vm.morePanels.map((panel) => panel.key)).toEqual(['notes']);
  });

  it('sem painel pronto, a barra é a de antes', () => {
    state.panels = [slot('wide', { mobile: false })];
    expect(at('/m').current.vm.bar.map((item) => item.key)).toEqual(['menu', 'more']);
  });

  it('abrir sobre um registro mantém o registro montado, e o voltar o reencontra', () => {
    const result = at('/m');
    act(() => result.current.workspace.openTab('view-dyn:pedidos:p1'));
    act(() => result.current.vm.openBarItem('panel'));
    expect(result.current.path).toBe('/m/p/assistant');
    expect(result.current.vm.panes).toEqual([expect.objectContaining({ tabKey: 'view-dyn:pedidos:p1', active: false })]);
    expect(result.current.vm.activePanel?.key).toBe('assistant');
    expect(result.current.vm.title).toBe('Painel assistant');
    act(() => result.current.vm.goBack?.());
    expect(result.current.path).toBe('/m/t/view-dyn%3Apedidos%3Ap1');
    // Continua montado, escondido: a resposta em andamento não para porque a pessoa foi conferir o registro.
    expect(result.current.vm.panels.map(({ panel }) => panel.key)).toEqual(['assistant', 'notes']);
    expect(result.current.vm.activePanel).toBeNull();
  });

  it('aberto do menu, dispensa o título; e nada é montado antes da primeira vez', () => {
    const result = at('/m');
    expect(result.current.vm.panels).toEqual([]);
    act(() => result.current.vm.openBarItem('panel'));
    expect(result.current.vm.title).toBeNull();
  });

  it('o endereço de um painel que a pessoa não tem abre o aviso, e não a tela em branco', () => {
    const { vm } = at('/m/p/wide').current;
    expect(vm.view).toBe('panel');
    expect(vm.activePanel).toBeNull();
    expect(vm.goBack).not.toBeNull();
  });
});
