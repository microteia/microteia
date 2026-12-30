import { describe, expect, it } from 'vitest';
import type { ConversationThread } from '../schema/conversation/conversation';
import type { ConversationInboxFilter } from './conversationInbox';
import { matchesConversationFilter, mergeConversationPages, planConversationQueries } from './conversationInbox';

const thread = (id: string, patch: Partial<ConversationThread> = {}): ConversationThread => ({
  id, channelId: 'c1', channelName: 'Principal', contactId: id, contactName: 'José Araújo', contactPhone: '+5571999990000', status: 'queued',
  assigneeId: null, assigneeName: '', preview: 'Bom dia', unread: 0, createdAt: 0, lastMessageAt: 0, lastInboundAt: 0, closedAt: null,
  unreadSinceRef: null, firstRef: null, continuationOf: null, ...patch,
});
const filter = (patch: Partial<ConversationInboxFilter> = {}): ConversationInboxFilter =>
  ({ situations: [], channelIds: [], tagIds: [], search: '', ...patch });

describe('planConversationQueries', () => {
  const plan = (patch: Partial<ConversationInboxFilter>) =>
    planConversationQueries(filter(patch), 'eu', 50).map(({ statuses, assigneeId, tagIds }) => [statuses.join(), assigneeId, tagIds.length]);

  it('minhas e fila são duas consultas, e nenhuma traz as conversas de outra pessoa', () => {
    expect(plan({ situations: ['mine', 'queue'] })).toEqual([['queued', null, 0], ['human', 'eu', 0]]);
  });
  it('sem filtro, uma consulta traz tudo', () => {
    expect(plan({})).toEqual([['queued,human,closed', null, 0]]);
  });
  it('as etiquetas vão à consulta até o limite dela', () => {
    expect(plan({ situations: ['mine'], tagIds: ['a'] })).toEqual([['human', 'eu', 1]]);
    expect(plan({ situations: ['closed'], tagIds: Array.from({ length: 11 }, (_, index) => `t${index}`) })).toEqual([['closed', null, 0]]);
  });
});

describe('mergeConversationPages', () => {
  it('junta por recência e não repete a que mudou de consulta', () => {
    const merged = mergeConversationPages([
      { threads: [thread('b', { lastMessageAt: 2 })], max: 50 },
      { threads: [thread('c', { lastMessageAt: 3 }), thread('b', { lastMessageAt: 2 })], max: 50 },
    ]);
    expect([merged.threads.map((one) => one.id), merged.hasMore]).toEqual([['c', 'b'], false]);
  });
  it('não mostra o que fica além do alcance de uma página cheia', () => {
    const merged = mergeConversationPages([
      { threads: [thread('z', { lastMessageAt: 9 }), thread('y', { lastMessageAt: 8 })], max: 2 },
      { threads: [thread('velha', { lastMessageAt: 1 })], max: 2 },
    ]);
    expect([merged.threads.map((one) => one.id), merged.hasMore]).toEqual([['z', 'y'], true]);
  });
});

describe('matchesConversationFilter', () => {
  const matches = (patch: Partial<ConversationInboxFilter>, one: Partial<ConversationThread> = {}) =>
    matchesConversationFilter(thread('a', one), filter(patch), 'eu');

  it('separa as minhas das de outra pessoa', () => {
    expect(matches({ situations: ['mine'] }, { status: 'human', assigneeId: 'eu' })).toBe(true);
    expect(matches({ situations: ['mine'] }, { status: 'human', assigneeId: 'outra' })).toBe(false);
    expect(matches({ situations: ['mine'] }, { status: 'closed', assigneeId: 'eu' })).toBe(false);
  });
  it('acha sem acento e pelo telefone como a pessoa o digita', () => {
    expect(matches({ search: 'araujo' })).toBe(true);
    expect(matches({ search: '(71) 99999-0000' })).toBe(true);
    expect(matches({ search: 'sala 71' })).toBe(false);
  });
  it('a conversa de antes das etiquetas não tem nenhuma', () => {
    expect(matches({ tagIds: ['t'] })).toBe(false);
    expect(matches({ tagIds: ['t', 'u'] }, { tagIds: ['u'] })).toBe(true);
  });
});
