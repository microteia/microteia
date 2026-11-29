import { describe, expect, it } from 'vitest';
import { isBookkeepingWrite, withoutBookkeeping } from './recordBookkeeping';

describe('a gravação de contabilidade', () => {
  it('só `keyRefs` ou só `searchTerms` mudou: não é fato de negócio', () => {
    expect(isBookkeepingWrite({ a: 1 }, { a: 1, keyRefs: { k: 'x' } })).toBe(true);
    expect(isBookkeepingWrite({ a: 1, searchTerms: ['re'] }, { a: 1, searchTerms: ['re', 'rex'] })).toBe(true);
    expect(isBookkeepingWrite({ a: 1 }, { a: 1, keyRefs: {}, searchTerms: ['re'] })).toBe(true);
  });

  it('qualquer outro campo junto faz dela uma gravação de verdade', () => {
    expect(isBookkeepingWrite({ a: 1 }, { a: 2, searchTerms: ['re'] })).toBe(false);
    expect(isBookkeepingWrite({ a: 1 }, { a: 2, keyRefs: { k: 'x' } })).toBe(false);
  });

  it('nada mudou, criou ou apagou: não é contabilidade', () => {
    expect(isBookkeepingWrite({ a: 1 }, { a: 1 })).toBe(false);
    expect(isBookkeepingWrite(null, { searchTerms: [] })).toBe(false);
    expect(isBookkeepingWrite({ searchTerms: [] }, null)).toBe(false);
  });
});

describe('o carimbo de criação que faltava (#77)', () => {
  it('preencher o `createdAt` ausente é contabilidade, sozinho ou junto de outra contabilidade', () => {
    expect(isBookkeepingWrite({ a: 1 }, { a: 1, createdAt: 't' })).toBe(true);
    expect(isBookkeepingWrite({ a: 1, createdAt: null }, { a: 1, createdAt: 't', searchTerms: ['x'] })).toBe(true);
  });

  it('trocar ou apagar uma data que existia não é', () => {
    expect(isBookkeepingWrite({ a: 1, createdAt: 't1' }, { a: 1, createdAt: 't2' })).toBe(false);
    expect(isBookkeepingWrite({ a: 1, createdAt: 't1' }, { a: 1 })).toBe(false);
    expect(isBookkeepingWrite({ a: 1 }, { a: 2, createdAt: 't' })).toBe(false);
  });
});

describe('o registro como quem está fora o lê (#76)', () => {
  it('sai sem os campos que a plataforma mantém, e o resto intacto', () => {
    expect(withoutBookkeeping({ id: 'r1', nome: 'A', searchTerms: ['a'], keyRefs: { k: 'x' }, visibilityRoot: 'E1', createdAt: 't' }))
      .toEqual({ id: 'r1', nome: 'A', createdAt: 't' });
  });

  it('o registro sem nada a tirar volta o mesmo objeto', () => {
    const record = { id: 'r1', nome: 'A' };
    expect(withoutBookkeeping(record)).toBe(record);
  });
});
