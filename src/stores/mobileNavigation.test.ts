import { describe, expect, it } from 'vitest';
import { MOBILE_STACK_LIMIT, pushMobileTab, readMobileHistory, replaceMobileTab } from './mobileNavigation';
import { isMobilePath, mobilePanelPath, mobileTabPath, parseMobilePath } from '../shared/constants/mobilePaths';

describe('histórico do celular', () => {
  it('lê só o que entende: o estado pode ter sido escrito por outra parte do app', () => {
    expect(readMobileHistory(null)).toEqual({ stack: [], depth: 0 });
    expect(readMobileHistory({ stack: ['a', 3, ''], depth: -1 })).toEqual({ stack: ['a'], depth: 0 });
    expect(readMobileHistory({ stack: ['a'], depth: 2 })).toEqual({ stack: ['a'], depth: 2 });
  });

  it('a aba que já estava na pilha sobe, em vez de repetir', () => {
    expect(pushMobileTab(['a', 'b'], 'a')).toEqual(['b', 'a']);
  });

  it('a pilha tem teto, e quem sai é a mais antiga', () => {
    const full = Array.from({ length: MOBILE_STACK_LIMIT }, (_, index) => `t${index}`);
    const pushed = pushMobileTab(full, 'nova');
    expect(pushed).toHaveLength(MOBILE_STACK_LIMIT);
    expect(pushed).not.toContain('t0');
    expect(pushed.at(-1)).toBe('nova');
  });

  it('a aba canônica toma o lugar da que a chamou', () => {
    expect(replaceMobileTab(['lista', 'record:x/1'], 'record:x/1', 'view')).toEqual(['lista', 'view']);
  });
});

describe('endereço do celular', () => {
  it('a chave da aba vai e volta, com barra e dois-pontos', () => {
    const key = 'record:clientes/a b/1';
    expect(parseMobilePath(mobileTabPath(key))).toEqual({ kind: 'tab', tabKey: key });
  });

  it('reconhece o menu, a aba "Mais" e só o que é da casca', () => {
    expect(parseMobilePath('/m')).toEqual({ kind: 'menu' });
    expect(parseMobilePath('/m/more')).toEqual({ kind: 'more' });
    expect(parseMobilePath('/m/t/')).toEqual({ kind: 'menu' });
    expect(parseMobilePath('/m/p/')).toEqual({ kind: 'menu' });
    expect(isMobilePath('/microteia/profile')).toBe(false);
  });

  it('o painel do dock tem endereço próprio (#160)', () => {
    expect(parseMobilePath(mobilePanelPath('notas/1'))).toEqual({ kind: 'panel', panelKey: 'notas/1' });
  });

  it('um endereço mal codificado não derruba o app', () => {
    expect(parseMobilePath('/m/t/%E0%A4%A')).toEqual({ kind: 'tab', tabKey: '%E0%A4%A' });
  });
});
