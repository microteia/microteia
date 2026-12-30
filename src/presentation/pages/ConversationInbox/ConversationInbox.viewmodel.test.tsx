// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ConversationListQuery } from '../../../domain/repositories/IConversationService';
import type { ConversationThread } from '../../../domain/schema/conversation/conversation';
import { useConversationInboxViewModel } from './ConversationInbox.viewmodel';

const state = vi.hoisted(() => ({ permissions: [] as string[], threads: [] as unknown[] }));
const service = vi.hoisted(() => ({ watchThreads: vi.fn() }));
const stable = vi.hoisted(() => ({
  di: {} as object, tenant: { currentTenant: { id: 't1' } }, auth: { user: { id: 'eu' } }, openTab: vi.fn(),
  t: (key: string) => key, format: { formatShortWhen: () => '' }, tags: [{ id: 'vip', name: 'VIP', color: '' }],
}));

vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => Object.assign(stable.di, { conversationService: service }) }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => stable.tenant }));
vi.mock('../../../stores/useAuth', () => ({ useAuth: () => stable.auth }));
vi.mock('../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: (one: string) => state.permissions.includes(one) }) }));
vi.mock('../../../stores/useTags', () => ({ useTags: () => ({ availableTagLists: [{ collection: 'conversationTags' }], getTags: () => stable.tags }) }));
vi.mock('../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: stable.openTab }) }));
vi.mock('../../shared/i18n/useT', () => ({ useT: () => stable.t, useLocaleFormat: () => stable.format }));

const thread = (id: string, patch: Partial<ConversationThread> = {}) => ({
  id, channelId: 'c1', channelName: 'Principal', contactName: id, contactPhone: null, status: 'queued', assigneeId: null, assigneeName: '',
  preview: 'oi', unread: 0, lastMessageAt: 1, ...patch,
}) as ConversationThread;
const render = () => renderHook(() => useConversationInboxViewModel()).result;
const asked = () => service.watchThreads.mock.calls.map(([, query]) => [(query as ConversationListQuery).statuses.join(), (query as ConversationListQuery).assigneeId]);

beforeEach(() => {
  vi.clearAllMocks();
  state.permissions = ['conversation-inbox.reply'];
  state.threads = [thread('minha', { status: 'human', assigneeId: 'eu', lastMessageAt: 2, tagIds: ['vip'] }), thread('na fila')];
  service.watchThreads.mockImplementation((_t: string, query: ConversationListQuery, onChange: (value: unknown[]) => void) => {
    onChange((state.threads as ConversationThread[]).filter((one) =>
      query.statuses.includes(one.status) && (query.assigneeId === null || one.assigneeId === query.assigneeId)));
    return () => undefined;
  });
});

it('abre nas minhas e na fila; quem só lê, nas que estão em andamento', () => {
  const vm = render();
  expect(asked()).toEqual([['queued', null], ['human', 'eu']]);
  expect(vm.current.rows.map((row) => [row.id, row.situation, row.tags.length])).toEqual([['minha', 'mine', 1], ['na fila', 'queue', 0]]);
  service.watchThreads.mockClear();
  state.permissions = [];
  render();
  expect(asked()).toEqual([['queued,human', null]]);
});

it('a busca filtra o que está na tela sem ler de novo', () => {
  const vm = render();
  service.watchThreads.mockClear();
  act(() => vm.current.setFilterTokens([...vm.current.filterTokens, { key: 'search', values: ['fila'] }]));
  expect(vm.current.rows.map((row) => row.id)).toEqual(['na fila']);
  expect(service.watchThreads).not.toHaveBeenCalled();
});

it('clicar abre a conversa na aba dela', () => {
  render().current.open('x1');
  expect(stable.openTab).toHaveBeenCalledWith('view-conversation:x1');
});
