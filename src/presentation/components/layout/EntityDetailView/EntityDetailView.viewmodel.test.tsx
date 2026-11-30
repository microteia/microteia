// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { useEntityDetailViewModel } from './EntityDetailView.viewmodel';

const TABS = ['data', 'a', 'b', 'c'];

const Bar = ({ active }: { active: string }) => {
  const { tabBarRef } = useEntityDetailViewModel({ activeTab: active, isNew: false, showNotesTab: false, showDocsTab: false, extraTabCount: 3 });
  return (
    <div ref={tabBarRef} role="tablist">
      {TABS.map((tab) => <button key={tab} role="tab" aria-selected={tab === active}>{tab}</button>)}
    </div>
  );
};

/** O jsdom não mede layout: a barra passa a ter a largura que o teste disser. */
const sizeBar = (scrollWidth: number, clientWidth: number) => {
  const bar = screen.getByRole('tablist');
  Object.defineProperty(bar, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(bar, 'clientWidth', { configurable: true, value: clientWidth });
  return bar;
};

const wheel = (bar: HTMLElement, deltaY: number, deltaX = 0) => {
  const event = new WheelEvent('wheel', { deltaY, deltaX, cancelable: true });
  bar.dispatchEvent(event);
  return event;
};

let scrolledIntoView: string[] = [];

beforeEach(() => {
  scrolledIntoView = [];
  HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) {
    scrolledIntoView.push(this.textContent ?? '');
  };
});

afterEach(cleanup);

describe('a barra de abas do detalhe alcança toda aba, em qualquer largura (#82)', () => {
  it('registro novo, ou sem aba além de Dados, não tem barra', () => {
    const input = { activeTab: 'data', showNotesTab: false, showDocsTab: false };
    const probe = (isNew: boolean, extraTabCount: number) =>
      renderHook(() => useEntityDetailViewModel({ ...input, isNew, extraTabCount })).result.current.showTabBar;
    expect(probe(true, 3)).toBe(false);
    expect(probe(false, 0)).toBe(false);
    expect(probe(false, 1)).toBe(true);
  });

  it('a aba ativa é trazida para a vista — também quando chega de fora, já além da borda', () => {
    const { rerender } = render(<Bar active="c" />);
    expect(scrolledIntoView).toEqual(['c']);
    rerender(<Bar active="a" />);
    expect(scrolledIntoView).toEqual(['c', 'a']);
  });

  it('a roda vertical do mouse rola a barra na horizontal quando as abas não cabem', () => {
    render(<Bar active="data" />);
    const bar = sizeBar(1434, 956);
    const event = wheel(bar, 120);
    expect(bar.scrollLeft).toBe(120);
    expect(event.defaultPrevented).toBe(true);
  });

  it('com as abas cabendo, a roda segue o caminho normal', () => {
    render(<Bar active="data" />);
    const bar = sizeBar(900, 956);
    const event = wheel(bar, 120);
    expect(bar.scrollLeft).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });

  it('o gesto já horizontal (trackpad, shift+roda) fica com o navegador', () => {
    render(<Bar active="data" />);
    const bar = sizeBar(1434, 956);
    const event = wheel(bar, 10, 80);
    expect(bar.scrollLeft).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });
});
