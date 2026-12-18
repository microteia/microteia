// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMobileMoreViewModel } from './MobileMore.viewmodel';

const state = vi.hoisted(() => ({ preferred: null as string | null, setTheme: vi.fn() }));

vi.mock('../../../../../stores/useTheme', () => ({
  AUTOMATIC_THEME: 'automatic',
  useTheme: () => ({
    themeId: 'dark',
    preferred: state.preferred,
    available: [
      { id: 'dark', name: '@core.theme/theme.dark', base: 'dark', primaryColor: 'p-dark', backgroundColor: 'b-dark' },
      { id: 'white', name: '@core.theme/theme.white', base: 'light', primaryColor: 'p-white', backgroundColor: 'b-white' },
    ],
    setTheme: state.setTheme,
  }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../../../../stores/useAuth', () => ({
  useAuth: () => ({ user: { email: 'a@b.c' }, effectiveName: 'A', effectivePhotoURL: null, signOut: vi.fn() }),
}));
vi.mock('../../../../../stores/useTenant', () => ({
  useTenant: () => ({ currentTenant: { id: 't1' }, availableTenants: [{ id: 't1', name: 'T1' }], selectTenant: vi.fn() }),
}));
vi.mock('../../../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: vi.fn() }) }));
vi.mock('../../../../../stores/useWorkingContainer', () => ({ useWorkingContainer: () => ({ collection: null }) }));
vi.mock('../../../../../stores/useScreenDefinitions', () => ({ useScreenDefinitions: () => ({ getDefinition: () => undefined }) }));
vi.mock('../../../../../stores/useNotification', () => ({ useNotification: () => ({ notify: vi.fn() }) }));
vi.mock('../../../../shared/i18n/useT', () => ({
  useT: () => (key: string) => key,
  useLabel: () => (value?: string) => value ?? '',
}));

describe('aparência no "Mais" do celular (#169)', () => {
  beforeEach(() => {
    state.preferred = null;
    state.setTheme.mockReset();
  });

  it('quem nunca escolheu vê "Automático", com a amostra do tema em vigor, à frente dos temas', () => {
    const { result } = renderHook(() => useMobileMoreViewModel());
    expect(result.current.themeLabel).toBe('@core.theme/theme.automatic');
    expect(result.current.themeOptions.map((option) => [option.id, option.chosen])).toEqual([
      ['automatic', true], ['dark', false], ['white', false],
    ]);
    expect(result.current.themeOptions[0]).toMatchObject({ primaryColor: 'p-dark', backgroundColor: 'b-dark' });
  });

  it('escolher grava na mesma preferência do computador e fecha a lista', () => {
    const { result } = renderHook(() => useMobileMoreViewModel());
    act(() => result.current.toggleThemes());
    expect(result.current.themesOpen).toBe(true);
    act(() => result.current.selectTheme('white'));
    expect(state.setTheme).toHaveBeenCalledWith('white');
    expect(result.current.themesOpen).toBe(false);
  });

  it('a escolha gravada aparece marcada; a de um tema que saiu vale como automático', () => {
    state.preferred = 'white';
    expect(renderHook(() => useMobileMoreViewModel()).result.current.themeLabel).toBe('@core.theme/theme.white');

    state.preferred = 'removed-theme';
    expect(renderHook(() => useMobileMoreViewModel()).result.current.themeLabel).toBe('@core.theme/theme.automatic');
  });
});
