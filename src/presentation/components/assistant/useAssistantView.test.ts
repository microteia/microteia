// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAssistantView } from './useAssistantView';

const state = vi.hoisted(() => ({
  panel: { tabKeys: [] as string[], activeTabKey: null as string | null },
  titles: {} as Record<string, string>,
  permissions: ['pedidos.read'],
}));
const screens = [
  { id: 'meus-pedidos', dataCollection: 'pedidos', titleSingular: 'Pedido', titlePlural: 'Pedidos', fields: [] },
  { id: 'folha', titleSingular: 'Folha', titlePlural: 'Folhas', fields: [] },
];

vi.mock('../../../stores/useWorkspace', () => ({
  useWorkspace: () => ({ panels: { p: state.panel }, activePanelId: 'p', tabTitleOverrides: state.titles }),
}));
vi.mock('../../../stores/useScreenDefinitions', () => ({ useScreenDefinitions: () => ({ dynamicScreens: screens }) }));
vi.mock('../../../stores/useAuthorization', () => {
  const can = (permission: string) => state.permissions.includes(permission);
  return { useAuthorization: () => ({ can }) };
});

const open = (active: string | null, below: string[] = []) => {
  state.panel = { tabKeys: active ? [...below, active] : below, activeTabKey: active };
};

describe('useAssistantView — a tela que acompanha a pergunta (#160)', () => {
  beforeEach(() => { state.titles = {}; });

  it('manda a COLEÇÃO, e não a chave da tela, e mostra o nome do registro', () => {
    open('view-dyn:meus-pedidos:p1');
    state.titles = { 'view-dyn:meus-pedidos:p1': '1042' };
    const { result } = renderHook(() => useAssistantView());
    expect(result.current.view).toEqual({ collection: 'pedidos', recordId: 'p1' });
    expect(result.current.label).toBe('Pedido · 1042');
  });

  it('no celular, o assistente cobre a tela: vale a de cima da pilha', () => {
    open(null, ['dyn:meus-pedidos', 'view-dyn:meus-pedidos:p1']);
    expect(renderHook(() => useAssistantView()).result.current.view?.recordId).toBe('p1');
  });

  it('a tela que a pessoa não lê e a que não é de registro não vão', () => {
    open('view-dyn:folha:f1');
    expect(renderHook(() => useAssistantView()).result.current.view).toBeNull();
    open('tasks');
    expect(renderHook(() => useAssistantView()).result.current.view).toBeNull();
  });

  it('tirar vale para aquela tela; abrir outra volta a oferecer', () => {
    open('view-dyn:meus-pedidos:p1');
    const { result, rerender } = renderHook(() => useAssistantView());
    act(() => result.current.dismiss());
    expect(result.current.view).toBeNull();
    open('view-dyn:meus-pedidos:p2');
    rerender();
    expect(result.current.view?.recordId).toBe('p2');
  });
});
