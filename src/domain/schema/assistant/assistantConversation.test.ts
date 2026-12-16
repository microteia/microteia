import { describe, expect, it } from 'vitest';
import { readAssistantView } from './assistantConversation';

describe('readAssistantView — a tela aberta como veio no pedido (#160)', () => {
  it('lê a coleção e o registro, sem espaço em volta', () => {
    expect(readAssistantView({ collection: ' orders ', recordId: ' o1 ' })).toEqual({ collection: 'orders', recordId: 'o1' });
    expect(readAssistantView({ collection: 'orders', recordId: '' })).toEqual({ collection: 'orders' });
  });

  it('o que não diz uma coleção, ou traz um caminho, não é uma tela', () => {
    for (const raw of [undefined, null, 'orders', {}, { collection: 1 }, { collection: 'a/b/c' }, { collection: 'orders', recordId: 'a/notes/b' }]) {
      expect(readAssistantView(raw)).toBeUndefined();
    }
  });
});
