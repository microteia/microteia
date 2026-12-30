// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationMessage, ConversationThread } from '../../../domain/schema/conversation/conversation';
import { useViewConversationViewModel } from './ViewConversation.viewmodel';

const HOUR = 3_600_000;
const state = vi.hoisted(() => ({ thread: null as unknown, messages: [] as unknown[], permissions: [] as string[] }));
const service = vi.hoisted(() => ({
  watchThread: vi.fn((_t: string, _id: string, onChange: (value: unknown) => void) => { onChange(state.thread); return () => undefined; }),
  watchMessages: vi.fn((_t: string, _id: string, _max: number, onChange: (value: unknown[]) => void) => { onChange(state.messages); return () => undefined; }),
  move: vi.fn(async () => undefined),
  reply: vi.fn(async () => true),
  note: vi.fn(async () => undefined),
  setTags: vi.fn<(tenant: string, thread: string, tagIds: readonly string[]) => Promise<void>>(async () => undefined),
}));
const notify = vi.hoisted(() => vi.fn());
const stable = vi.hoisted(() => ({
  di: {} as object, tenant: { currentTenant: { id: 't1' } }, auth: { user: { id: 'eu' } },
  t: (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key), label: (value: string) => value,
  format: { formatDay: (value: Date) => `dia ${value.getDate()}` },
  tags: { availableTagLists: [{ collection: 'conversationTags' }] },
  workspace: { setTabTitle: vi.fn(), closeTab: vi.fn(), activePanelId: 'main' },
}));

vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => Object.assign(stable.di, { conversationService: service }) }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => stable.tenant }));
vi.mock('../../../stores/useAuth', () => ({ useAuth: () => stable.auth }));
vi.mock('../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: (one: string) => state.permissions.includes(one) }) }));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify }) }));
vi.mock('../../shared/i18n/useT', () => ({ useT: () => stable.t, useLabel: () => stable.label, useLocaleFormat: () => stable.format }));
vi.mock('../../../stores/useTags', () => ({ useTags: () => stable.tags }));
vi.mock('../../../stores/useWorkspace', () => ({ useWorkspace: () => stable.workspace }));
vi.mock('../../shared/entityScreen/useTagAdapter', () => ({
  useTagAdapter: (_c: string, tagIdsOf: (id: string) => string[], setTags: (id: string, ids: string[]) => Promise<void>) => ({
    getAppliedTags: (id: string) => tagIdsOf(id).map((one) => ({ id: one, name: one, color: '' })), setTags,
  }),
}));

const threadOf = (patch: Partial<ConversationThread> = {}) => ({
  id: 'th', contactName: 'Ana', contactPhone: null, channelName: 'Principal', status: 'human', assigneeId: 'eu', assigneeName: 'Eu',
  unread: 0, lastInboundAt: Date.now() - HOUR, continuationOf: null, ...patch,
});
const open = (thread: Partial<ConversationThread> = {}, permissions = ['conversation-inbox.reply']) => {
  state.thread = threadOf(thread);
  state.permissions = permissions;
  return renderHook(() => useViewConversationViewModel('view-conversation:th')).result;
};
const keys = (vm: ReturnType<typeof open>) => vm.current.moves.map((move) => move.key);

beforeEach(() => { vi.clearAllMocks(); state.messages = []; });

describe('o que cada pessoa pode fazer', () => {
  it('só leitura não vê ação nem editor', () => {
    const vm = open({}, ['conversation-inbox.read']);
    expect(vm.current).toMatchObject({ canCompose: false, canTransfer: false, canErase: false });
    expect(keys(vm)).toEqual([]);
  });
  it('na fila se assume; com outra pessoa, só quem gerencia a toma; encerrada se reabre', () => {
    expect(keys(open({ status: 'queued', assigneeId: null }))).toEqual(['claim', 'close']);
    expect(keys(open({ assigneeId: 'outra' }))).toEqual([]);
    expect(keys(open({ assigneeId: 'outra' }, ['conversation-inbox.reply', 'conversation-inbox.manage']))).toEqual(['claim', 'release', 'close']);
    expect(keys(open({ status: 'closed' }))).toEqual(['reopen']);
  });
});

describe('responder', () => {
  it('passadas as 24 horas, o texto livre é bloqueado e a nota interna continua', () => {
    const vm = open({ lastInboundAt: Date.now() - 25 * HOUR });
    act(() => vm.current.setDraft('oi'));
    expect(vm.current).toMatchObject({ canSend: false, replyHint: { message: 'thread.window-closed', blocked: true } });
    act(() => vm.current.setMode('note'));
    expect(vm.current.canSend).toBe(true);
  });
  it('a falha de rede guarda o texto e repete o MESMO pedido; texto novo é outro pedido', async () => {
    const vm = open();
    service.reply.mockRejectedValueOnce(new Error('rede'));
    act(() => vm.current.setDraft('oi'));
    act(() => vm.current.send());
    await waitFor(() => expect(notify).toHaveBeenCalledWith('rede', 'error'));
    expect(vm.current.draft).toBe('oi');
    act(() => vm.current.send());
    await waitFor(() => expect(vm.current.draft).toBe(''));
    act(() => vm.current.setDraft('outra'));
    act(() => vm.current.send());
    await waitFor(() => expect(service.reply).toHaveBeenCalledTimes(3));
    const ids = (service.reply.mock.calls as unknown as string[][]).map((call) => call[2]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });
  it('a recusa do provedor avisa, e a mensagem fica na conversa', async () => {
    const vm = open();
    service.reply.mockResolvedValueOnce(false);
    act(() => vm.current.setDraft('oi'));
    act(() => vm.current.send());
    await waitFor(() => expect(notify).toHaveBeenCalledWith('compose.not-delivered', 'error'));
  });
});

it('marca como lida só a conversa que está com a pessoa', () => {
  open({ unread: 2, assigneeId: 'outra' });
  expect(service.move).not.toHaveBeenCalled();
  open({ unread: 2 });
  expect(service.move).toHaveBeenCalledWith('t1', 'th', 'markRead');
});

it('a citação mostra o texto da mensagem citada, e a conversa que sumiu é dita', () => {
  state.messages = [
    { id: 'b', text: 'sim', replyTo: 'a', sentAt: 2, author: { kind: 'contact', id: 'c' } },
    { id: 'a', text: 'pode?', replyTo: null, sentAt: 1, author: { kind: 'contact', id: 'c' } },
  ] as ConversationMessage[];
  expect(open().current.messages[0].quoted).toBe('pode?');
  state.thread = null;
  expect(renderHook(() => useViewConversationViewModel('view-conversation:th')).result.current.state).toBe('gone');
});

it('o dia aparece na primeira mensagem dele, e a fala seguida da mesma pessoa é uma só', () => {
  const at = (day: number, minute: number) => new Date(2026, 0, day, 10, minute).getTime();
  const said = (id: string, sentAt: number, author: string) => ({ id, text: id, replyTo: null, sentAt, direction: 'out', author: { kind: 'member', id: author } });
  state.messages = [said('e', at(2, 30), 'u1'), said('d', at(2, 2), 'u1'), said('c', at(2, 1), 'u2'), said('b', at(2, 0), 'u2'), said('a', at(1, 59), 'u2')];
  expect(open().current.messages.map((row) => [row.message.id, row.day, row.grouped])).toEqual([
    ['e', null, false], ['d', null, false], ['c', null, true], ['b', 'dia 2', false], ['a', 'dia 1', false],
  ]);
});

describe('as etiquetas', () => {
  it('aparecem na hora, e voltam atrás quando a gravação falha', async () => {
    const vm = open({ tagIds: ['a'] });
    service.setTags.mockRejectedValueOnce(new Error('rede'));
    act(() => { void vm.current.tagAdapter.setTags('th', ['a', 'b']); });
    expect(vm.current.tags.map((tag) => tag.id)).toEqual(['a', 'b']);
    await waitFor(() => expect(vm.current.tags.map((tag) => tag.id)).toEqual(['a']));
    expect(notify).toHaveBeenCalledWith('rede', 'error');
  });
  it('quem só lê não as muda', () => {
    expect(open({}, ['conversation-inbox.read']).current.canTag).toBe(false);
  });
});

it('Enter envia; com Shift, ou no meio de um acento, não', async () => {
  const vm = open();
  act(() => vm.current.setDraft('oi'));
  const press = (patch: object) => act(() => vm.current.onDraftKeyDown({
    key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), ...patch,
  } as never));
  press({ shiftKey: true });
  press({ nativeEvent: { isComposing: true } });
  expect(service.reply).not.toHaveBeenCalled();
  press({});
  await waitFor(() => expect(service.reply).toHaveBeenCalledTimes(1));
});
