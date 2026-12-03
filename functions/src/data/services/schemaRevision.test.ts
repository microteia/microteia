import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { RevisionedTenantCache } from './schemaRevision';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

const deferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};

/** Um escritório cujo carimbo o teste move, e uma leitura que só termina quando o teste manda. */
const setup = () => {
  const state = { revision: 1 as number | null };
  const loads: Deferred<string>[] = [];
  const db = {
    doc: () => ({ get: async () => ({ exists: state.revision !== null, get: () => state.revision }) }),
  } as unknown as Firestore;
  const cache = new RevisionedTenantCache<string>(db, () => {
    const load = deferred<string>();
    loads.push(load);
    return load.promise;
  }, 60_000, 0);
  return { state, loads, cache };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Uma rajada de 100 registros numa instância recém-criada fazia 100 leituras de todas as telas e de cada
 * pacote ao mesmo tempo, e a instância de 256 MiB caía levando a auditoria e os eventos de automação
 * daqueles registros (#108).
 */
describe('RevisionedTenantCache — uma leitura por escritório de cada vez (#108)', () => {
  it('os pedidos que chegam juntos a frio esperam pela MESMA leitura', async () => {
    const { loads, cache } = setup();
    const all = Promise.all(Array.from({ length: 20 }, () => cache.get('t1')));
    await settle();
    expect(loads).toHaveLength(1);
    loads[0].resolve('v1');
    expect(new Set(await all)).toEqual(new Set(['v1']));
  });

  it('a leitura que começou com um carimbo MAIS NOVO serve a quem leu o de antes; a de carimbo mais velho, não', async () => {
    const { state, loads, cache } = setup();
    const first = cache.get('t1');
    await settle();
    state.revision = 2;
    const second = cache.get('t1');
    await settle();
    expect(loads).toHaveLength(2);
    const third = cache.get('t1');
    await settle();
    expect(loads).toHaveLength(2);
    loads[0].resolve('v1');
    loads[1].resolve('v2');
    expect(await first).toBe('v1');
    expect(await second).toBe('v2');
    expect(await third).toBe('v2');
  });

  it('quem pede a declaração fresca não aproveita a leitura que começou antes do pedido', async () => {
    const { loads, cache } = setup();
    const before = cache.get('t1');
    await settle();
    cache.invalidate('t1');
    const fresh = cache.get('t1');
    await settle();
    expect(loads).toHaveLength(2);
    loads[1].resolve('fresh');
    loads[0].resolve('stale');
    expect(await fresh).toBe('fresh');
    expect(await before).toBe('stale');
  });

  it('a leitura de antes do pedido, terminando depois, não é guardada por cima da fresca', async () => {
    const { loads, cache } = setup();
    void cache.get('t1');
    await settle();
    cache.invalidate('t1');
    const fresh = cache.get('t1');
    await settle();
    loads[1].resolve('fresh');
    await fresh;
    loads[0].resolve('stale');
    await settle();
    expect(await cache.get('t1')).toBe('fresh');
    expect(loads).toHaveLength(2);
  });

  it('a leitura mais velha que termina por último não sobrescreve a mais nova', async () => {
    const { state, loads, cache } = setup();
    const older = cache.get('t1');
    await settle();
    state.revision = 2;
    const newer = cache.get('t1');
    await settle();
    loads[1].resolve('v2');
    await newer;
    loads[0].resolve('v1');
    await older;
    expect(await cache.get('t1')).toBe('v2');
  });

  it('a leitura que falha chega a todos que esperavam, não fica guardada, e o pedido seguinte lê de novo', async () => {
    const { loads, cache } = setup();
    const a = cache.get('t1');
    const b = cache.get('t1');
    await settle();
    loads[0].reject(new Error('caiu'));
    await expect(a).rejects.toThrow('caiu');
    await expect(b).rejects.toThrow('caiu');
    const retry = cache.get('t1');
    await settle();
    expect(loads).toHaveLength(2);
    loads[1].resolve('v1');
    expect(await retry).toBe('v1');
  });

  it('escritórios diferentes não esperam um pelo outro', async () => {
    const { loads, cache } = setup();
    void cache.get('t1');
    void cache.get('t2');
    await settle();
    expect(loads).toHaveLength(2);
    loads.forEach((load) => load.resolve('v'));
  });
});
