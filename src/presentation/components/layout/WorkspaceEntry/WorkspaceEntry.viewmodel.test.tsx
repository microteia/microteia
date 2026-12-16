// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { saveShellPreference } from '../../../../infrastructure/device/shellPreference';
import { useWorkspaceEntryViewModel } from './WorkspaceEntry.viewmodel';

const at = (path: string) => renderHook(() => useWorkspaceEntryViewModel(), {
  wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
});

beforeEach(() => act(() => saveShellPreference('full')));

describe('WorkspaceEntry', () => {
  it('na versão completa, o endereço de sempre abre a casca de sempre', () => {
    expect(at('/app').result.current).toEqual({ kind: 'desktop' });
    expect(at('/microteia/profile').result.current).toEqual({ kind: 'desktop' });
  });

  it('o endereço do celular é da casca do celular em qualquer aparelho', () => {
    expect(at('/m').result.current).toEqual({ kind: 'phone' });
    expect(at('/m/t/profile').result.current).toEqual({ kind: 'phone' });
  });

  it('no celular, o app abre no menu', () => {
    act(() => saveShellPreference('phone'));
    expect(at('/app').result.current).toEqual({ kind: 'redirect', to: '/m' });
  });

  it('o link de um aviso leva o registro E o escritório', () => {
    act(() => saveShellPreference('phone'));
    expect(at('/microteia/record%3Aclientes%2F1?tenant=t9').result.current)
      .toEqual({ kind: 'redirect', to: '/m/t/record%3Aclientes%2F1?tenant=t9' });
  });

  it('trocar de versão com o app aberto troca a casca na hora', () => {
    const { result } = at('/app');
    act(() => saveShellPreference('phone'));
    expect(result.current).toEqual({ kind: 'redirect', to: '/m' });
  });
});
