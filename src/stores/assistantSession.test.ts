// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_CONVERSATION_TTL_MS, loadOpenConversation, saveOpenConversation } from './assistantSession';

const NOW = 1_800_000_000_000;

describe('a conversa do assistente que estava aberta, no aparelho (#160)', () => {
  beforeEach(() => window.localStorage.clear());

  it('volta para a mesma pessoa no mesmo escritório, e só para ela', () => {
    saveOpenConversation('u1:t1', 'c1', NOW);
    expect(loadOpenConversation('u1:t1', NOW + 1000)).toBe('c1');
    expect(loadOpenConversation('u2:t1', NOW)).toBeNull();
    expect(loadOpenConversation('u1:t2', NOW)).toBeNull();
    expect(loadOpenConversation(null, NOW)).toBeNull();
  });

  it('vencido o prazo, a entrada é a conversa nova', () => {
    saveOpenConversation('u1:t1', 'c1', NOW);
    expect(loadOpenConversation('u1:t1', NOW + OPEN_CONVERSATION_TTL_MS - 1)).toBe('c1');
    expect(loadOpenConversation('u1:t1', NOW + OPEN_CONVERSATION_TTL_MS)).toBeNull();
  });

  it('começar outra conversa esquece a anterior', () => {
    saveOpenConversation('u1:t1', 'c1', NOW);
    saveOpenConversation('u1:t1', null, NOW);
    expect(loadOpenConversation('u1:t1', NOW)).toBeNull();
  });

  it('o que não se entende não volta, e a falta de armazenamento não quebra', () => {
    for (const raw of ['{', '"c1"', 'null', '{"id":7,"at":1}', `{"id":"c1"}`]) {
      window.localStorage.setItem('microteia:assistant:u1:t1', raw);
      expect(loadOpenConversation('u1:t1', NOW)).toBeNull();
    }
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => saveOpenConversation('u1:t1', 'c1', NOW)).not.toThrow();
    refuse.mockRestore();
  });
});
