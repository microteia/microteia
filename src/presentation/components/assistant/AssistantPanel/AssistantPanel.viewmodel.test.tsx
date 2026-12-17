// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOpenConversation, saveOpenConversation } from '../../../../stores/assistantSession';
import { useAssistantPanelViewModel } from './AssistantPanel.viewmodel';

type Listener = (list: unknown[]) => void;
const io = vi.hoisted(() => ({ conversations: null as Listener | null, messages: new Map<string, Listener>() }));
const di = vi.hoisted(() => ({
  assistantRepository: {
    subscribeConversations: (_t: string, _u: string, _l: number, onChange: Listener) => { io.conversations = onChange; return () => undefined; },
    subscribeMessages: (_t: string, id: string, _l: number, onChange: Listener) => { io.messages.set(id, onChange); return () => undefined; },
  },
}));
const stable = vi.hoisted(() => ({
  t: (key: string) => key,
  label: (value: string) => value,
  subscribeIntent: () => () => undefined,
  view: { view: null, label: '', dismiss: () => undefined },
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => di }));
vi.mock('../../../../stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../../stores/useWorkspaceDock', () => ({ useWorkspaceDock: () => ({ subscribeIntent: stable.subscribeIntent }) }));
vi.mock('../../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: () => undefined }) }));
vi.mock('../../../../stores/useWorkingContainer', () => ({ useWorkingContainer: () => ({ selectedId: null }) }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => true }) }));
vi.mock('../../../shared/i18n/useT', () => ({ useT: () => stable.t, useLabel: () => stable.label }));
vi.mock('../../../shared/settings/useSettingValue', () => ({ useSettingValue: () => 'confirm' }));
vi.mock('../useAssistantView', () => ({ useAssistantView: () => stable.view }));

const conversation = (id: string) => ({ id, ownerId: 'u1', title: `Conversa ${id}`, status: 'idle', pendingCalls: [] });
const said = { seq: 0, role: 'user', kind: 'message', parts: [{ type: 'text', text: 'Olá' }], createdAt: 1 };

describe('a conversa continua aberta depois de o app ser recarregado (#160)', () => {
  beforeEach(() => { window.localStorage.clear(); io.messages.clear(); });

  it('reabre a que estava aberta, sem passar pela tela de conversa nova', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    expect(result.current.opening).toBe(true);
    act(() => { io.conversations?.([conversation('c2'), conversation('c1')]); io.messages.get('c1')?.([said]); });
    expect(result.current).toMatchObject({ opening: false, title: 'Conversa c1' });
    expect(result.current.items).toHaveLength(1);
  });

  it('a resposta que ainda está sendo escrita no servidor é anunciada; a execução que morreu, não', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    const running = (leaseUntil: number) => [{ ...conversation('c1'), status: 'running', leaseUntil }];
    act(() => { io.conversations?.(running(Date.now() + 60_000)); io.messages.get('c1')?.([said]); });
    expect(result.current.showThinking).toBe(true);
    act(() => io.conversations?.([conversation('c1')]));
    expect(result.current.showThinking).toBe(false);
    act(() => io.conversations?.(running(Date.now() - 1)));
    expect(result.current.showThinking).toBe(false);
  });

  it('a apagada em outro aparelho dá lugar à conversa nova, e é esquecida', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => io.conversations?.([conversation('c2')]));
    expect(result.current).toMatchObject({ opening: false, hasConversation: false });
    expect(loadOpenConversation('u1:t1', Date.now())).toBeNull();
  });

  it('escolher guarda a escolhida; começar outra a esquece', () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => io.conversations?.([conversation('c1')]));
    act(() => result.current.selectConversation('c1'));
    expect(loadOpenConversation('u1:t1', Date.now())).toBe('c1');
    act(() => result.current.newConversation());
    expect(loadOpenConversation('u1:t1', Date.now())).toBeNull();
  });
});
