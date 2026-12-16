import { describe, expect, it } from 'vitest';
import { fromMobileForm, moveMobileAction, toMobileForm, toggleMobileAction } from './screenMobileForm';

describe('as ações na aba "Celular"', () => {
  it('a lista volta como foi, inclusive vazia', () => {
    expect(fromMobileForm(toMobileForm({ enabled: true, actions: ['b', 'a'] }))).toEqual({ enabled: true, actions: ['b', 'a'] });
    expect(fromMobileForm(toMobileForm({ enabled: true, actions: [] }))).toEqual({ enabled: true, actions: [] });
  });

  it('quem nunca escolheu não declara nada; quem tira a lista de uma tela que a tinha grava "todas"', () => {
    const all = toMobileForm({ enabled: true });
    expect(all.actions).toBeNull();
    expect(fromMobileForm(all, { enabled: true })).toEqual({ enabled: true });
    expect(fromMobileForm(all, { enabled: true, actions: ['a'] })).toEqual({ enabled: true, actions: null });
    expect(fromMobileForm(all, { enabled: true, actions: null })).toEqual({ enabled: true, actions: null });
  });

  it('marcar põe no fim, desmarcar tira, e as setas param nas pontas', () => {
    expect(toggleMobileAction(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleMobileAction(['a', 'b'], 'a')).toEqual(['b']);
    expect(moveMobileAction(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveMobileAction(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moveMobileAction(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
  });
});
