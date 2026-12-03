import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { FirebasePortalRepository } from './FirebasePortalRepository';

type Snapshot = { docs: { id: string; data: () => Record<string, unknown> }[] };

/** Cada leitura de `screenDefinitions` só termina quando o teste manda, com as telas que ele der. */
const setup = () => {
  const reads: ((ids: string[]) => void)[] = [];
  const db = {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          get: () => new Promise<Snapshot>((resolve) => {
            reads.push((ids) => resolve({ docs: ids.map((id) => ({ id, data: () => ({ titleSingular: id }) })) }));
          }),
        }),
      }),
    }),
  } as unknown as Firestore;
  return { reads, repo: new FirebasePortalRepository(db) };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = (screens: { id: string }[]) => screens.map((screen) => screen.id);

/**
 * 100 registros gravados juntos numa instância recém-criada faziam 100 leituras de todas as telas, e a
 * projeção do portal caía por memória (#108).
 */
describe('FirebasePortalRepository.getScreens — uma leitura por escritório de cada vez (#108)', () => {
  it('os pedidos que chegam juntos a frio esperam pela MESMA leitura', async () => {
    const { reads, repo } = setup();
    const all = Promise.all(Array.from({ length: 20 }, () => repo.getScreens('t1')));
    await settle();
    expect(reads).toHaveLength(1);
    reads[0](['a']);
    expect((await all).map(ids)).toEqual(Array.from({ length: 20 }, () => ['a']));
  });

  it('quem pede `fresh` não espera pela leitura de antes, e quem chega depois espera pela dele', async () => {
    const { reads, repo } = setup();
    const before = repo.getScreens('t1');
    await settle();
    const fresh = repo.getScreens('t1', { fresh: true });
    const after = repo.getScreens('t1');
    await settle();
    expect(reads).toHaveLength(2);
    reads[1](['new']);
    reads[0](['old']);
    expect(ids(await fresh)).toEqual(['new']);
    expect(ids(await after)).toEqual(['new']);
    expect(ids(await before)).toEqual(['old']);
  });

  it('a leitura mais velha que termina por último não sobrescreve a mais nova no cache', async () => {
    const { reads, repo } = setup();
    void repo.getScreens('t1');
    await settle();
    const fresh = repo.getScreens('t1', { fresh: true });
    await settle();
    reads[1](['new']);
    await fresh;
    reads[0](['old']);
    await settle();
    expect(ids(await repo.getScreens('t1'))).toEqual(['new']);
    expect(reads).toHaveLength(2);
  });
});
