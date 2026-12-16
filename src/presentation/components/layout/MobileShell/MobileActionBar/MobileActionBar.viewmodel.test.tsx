// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScreenActionButton, ScreenActions } from '../../../../shared/entityScreen/useScreenActions';
import { useMobileActionBarViewModel } from './MobileActionBar.viewmodel';

const button = (key: string, onClick = vi.fn()): ScreenActionButton =>
  ({ key, iconKey: '', title: key, danger: false, disabled: false, onClick });
const actions = (buttons: ScreenActionButton[]) => ({ buttons }) as ScreenActions;
const keys = (buttons: ScreenActionButton[]) => buttons.map((one) => one.key);

describe('barra de ações do registro no celular', () => {
  it('duas à vista e o resto na lista', () => {
    const { result } = renderHook(() => useMobileActionBarViewModel(actions(['a', 'b', 'c', 'd'].map((key) => button(key)))));
    expect(keys(result.current.visible)).toEqual(['a', 'b']);
    expect(keys(result.current.rest)).toEqual(['c', 'd']);
  });

  it('escolher na lista fecha a lista e executa', () => {
    const run = vi.fn();
    const all = actions([button('a'), button('b'), button('c', run)]);
    const { result } = renderHook(() => useMobileActionBarViewModel(all));
    act(() => result.current.openList());
    expect(result.current.isListOpen).toBe(true);
    act(() => result.current.runFromList(result.current.rest[0]));
    expect(result.current.isListOpen).toBe(false);
    expect(run).toHaveBeenCalledOnce();
  });

  it('a lista fecha sozinha quando a última ação dela some', () => {
    const { result, rerender } = renderHook(({ all }) => useMobileActionBarViewModel(all), {
      initialProps: { all: actions([button('a'), button('b'), button('c')]) },
    });
    act(() => result.current.openList());
    rerender({ all: actions([button('a'), button('b')]) });
    expect(result.current.isListOpen).toBe(false);
  });
});
