import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { DATA_FIELD_RULE_PRESET_POINT } from '../../domain/schema/dataExtensionPoints';
import { ScreenDefinitionCache } from './ScreenDefinitionCache';
import { SCHEMA_INDEX_FORMAT, SCHEMA_INDEX_MAX_AGE_MS, SCHEMA_INDEX_MAX_BYTES } from './schemaIndex';

type Docs = Record<string, Record<string, unknown>>;
type StampDoc = { revision?: number; index?: Record<string, unknown> };

const field = (key: string) => ({ key, label: key, type: 'text', required: false, order: 0, origin: 'plugin' });

const preset = (key: string) => ({
  point: DATA_FIELD_RULE_PRESET_POINT,
  id: key.replace('/', '-'),
  apiVersion: 1,
  metadata: {
    key,
    label: `@docs/${key}`,
    mask: { templates: ['###.###', 'AA-##'] },
    format: [{ op: 'digits' }, { op: 'mask', templates: ['###.###'] }],
    validate: { pattern: '^\\d+$', message: '@docs/invalid' },
  },
});

const extension = (active: boolean, ...keys: string[]) =>
  ({ active, package: { manifest: { contributes: [...keys.map(preset), { point: 'workspace.page', id: 'p', apiVersion: 1 }] } } });

/**
 * O escritório como o Firestore o guarda, com as leituras anotadas. O teste faz o papel das outras
 * instâncias e do gatilho: muda as coleções e o carimbo entre uma leitura e outra.
 */
const office = () => {
  const state = {
    screenDefinitions: { a: { titleSingular: 'A', titleFieldKey: 'name', fields: [field('name')] } } as Docs,
    lookupDefinitions: { colors: { label: 'Colors' }, sizes: {} } as Docs,
    installed_extensions: { 'com.acme.docs': extension(true, 'com.acme/doc'), 'com.acme.off': extension(false, 'com.acme/off') } as Docs,
    stamp: { revision: 1 } as StampDoc | null,
    reads: [] as string[],
    writes: 0,
    onCollectionRead: undefined as (() => void) | undefined,
    failTransaction: false,
  };
  let queue: Promise<void> = Promise.resolve();
  const snapshot = () => {
    const doc = state.stamp === null ? null : structuredClone(state.stamp) as Record<string, unknown>;
    return { exists: doc !== null, get: (key: string) => doc?.[key] };
  };
  const db = {
    collection: (path: string) => ({
      get: async () => {
        const name = path.split('/').pop() as 'screenDefinitions' | 'lookupDefinitions' | 'installed_extensions';
        state.reads.push(name);
        const docs = Object.entries(structuredClone(state[name])).map(([id, data]) => ({ id, data: () => data }));
        state.onCollectionRead?.();
        return { docs };
      },
    }),
    doc: () => ({ get: async () => { state.reads.push('stamp'); return snapshot(); } }),
    // Uma de cada vez, como o Firestore isola as que tocam o mesmo documento.
    runTransaction: (run: (transaction: unknown) => Promise<void>) => {
      const turn = queue.then(async () => {
        if (state.failTransaction) throw new Error('contention');
        await run({
          get: async () => snapshot(),
          update: (_ref: unknown, data: StampDoc) => { state.writes += 1; state.stamp = { ...state.stamp, ...data }; },
        });
      });
      queue = turn.catch(() => undefined);
      return turn;
    },
  } as unknown as Firestore;
  /** Cada chamada é uma instância que parte a frio. */
  const coldInstance = () => new ScreenDefinitionCache(db, 300_000, 5_000);
  const readsOf = async (run: () => Promise<unknown>): Promise<string[]> => {
    state.reads.length = 0;
    await run();
    return [...state.reads].sort();
  };
  return { state, coldInstance, readsOf };
};

const ALL = ['installed_extensions', 'lookupDefinitions', 'screenDefinitions', 'stamp'];
const INDEXED = ['screenDefinitions', 'stamp'];

describe('o índice da declaração — a carga a frio sem ler listas e pacotes (#150)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('a primeira carga lê as coleções e guarda o índice; a instância seguinte lê só o carimbo e as telas', async () => {
    const { state, coldInstance, readsOf } = office();
    expect(await readsOf(() => coldInstance().getScreens('t1'))).toEqual(ALL);
    expect(state.writes).toBe(1);
    expect(await readsOf(() => coldInstance().getScreens('t1'))).toEqual(INDEXED);
    expect(state.writes).toBe(1);
  });

  it('o contexto montado do índice é IGUAL ao montado das coleções', async () => {
    const { coldInstance, readsOf } = office();
    const fromCollections = await coldInstance().getSchemaContext('t1');
    let fromIndex;
    expect(await readsOf(async () => { fromIndex = await coldInstance().getSchemaContext('t1'); })).toEqual(INDEXED);
    expect(fromIndex).toEqual(fromCollections);
    expect(fromCollections.lookups.get('colors')?.label).toBe('Colors');
    expect(fromCollections.lookups.get('sizes')?.label).toBe('sizes');
    expect(fromCollections.fieldRulePresets.has('com.acme/doc')).toBe(true);
    expect(fromCollections.fieldRulePresets.has('com.acme/off')).toBe(false);
  });

  it('a lista gravada em outra instância chega à quente na conferência do carimbo, sem esperar o TTL', async () => {
    const { state, coldInstance } = office();
    const warm = coldInstance();
    await warm.getLookups('t1');
    state.lookupDefinitions = { ...state.lookupDefinitions, shapes: { label: 'Shapes' } };
    state.stamp = { ...state.stamp, revision: 2 };
    vi.advanceTimersByTime(6_000);
    expect((await warm.getLookups('t1')).map((lookup) => lookup.collection)).toEqual(['colors', 'sizes', 'shapes']);
  });

  it('a extensão desligada deixa de valer assim que o carimbo anda', async () => {
    const { state, coldInstance } = office();
    await coldInstance().getScreens('t1');
    state.installed_extensions = { 'com.acme.docs': extension(false, 'com.acme/doc') };
    state.stamp = { ...state.stamp, revision: 2 };
    expect((await coldInstance().getSchemaContext('t1')).fieldRulePresets.has('com.acme/doc')).toBe(false);
  });

  it('o carimbo que anda DURANTE a carga impede de guardar o que ela leu', async () => {
    const { state, coldInstance, readsOf } = office();
    state.onCollectionRead = () => { state.stamp = { ...state.stamp, revision: 2 }; };
    await coldInstance().getScreens('t1');
    expect(state.writes).toBe(0);

    state.onCollectionRead = undefined;
    expect(await readsOf(() => coldInstance().getScreens('t1'))).toEqual(ALL);
    expect(state.stamp?.index?.revision).toBe(2);
  });

  it('duas instâncias a frio ao mesmo tempo: uma guarda, a outra aceita', async () => {
    const { state, coldInstance } = office();
    await Promise.all([coldInstance().getScreens('t1'), coldInstance().getScreens('t1')]);
    expect(state.writes).toBe(1);
  });

  it('quem pede a declaração FRESCA lê as coleções mesmo com o índice em dia; a carga seguinte volta a usá-lo', async () => {
    const { coldInstance, readsOf } = office();
    await coldInstance().getScreens('t1');
    const cache = coldInstance();
    cache.invalidate('t1');
    expect(await readsOf(() => cache.getScreens('t1'))).toEqual(ALL);
    vi.advanceTimersByTime(301_000);
    expect(await readsOf(() => cache.getScreens('t1'))).toEqual(INDEXED);
  });

  it('vence com o carimbo parado — o que cura a gravação que não o moveu', async () => {
    const { state, coldInstance, readsOf } = office();
    await coldInstance().getScreens('t1');
    state.lookupDefinitions = { only: { label: 'Only' } };
    vi.advanceTimersByTime(SCHEMA_INDEX_MAX_AGE_MS);
    const cache = coldInstance();
    expect(await readsOf(() => cache.getScreens('t1'))).toEqual(ALL);
    expect((await coldInstance().getLookups('t1')).map((lookup) => lookup.collection)).toEqual(['only']);
    expect(state.writes).toBe(2);
  });

  it.each([
    ['de outro formato', { format: SCHEMA_INDEX_FORMAT + 1 }],
    ['ilegível', { content: '{' }],
    ['sem a forma esperada', { content: '{"lookups":{}}' }],
    ['sem data', { builtAt: undefined }],
  ])('o índice %s é ignorado e refeito', async (_name, change) => {
    const { state, coldInstance, readsOf } = office();
    await coldInstance().getScreens('t1');
    state.stamp = { ...state.stamp, index: { ...state.stamp?.index, ...change } };
    expect(await readsOf(() => coldInstance().getScreens('t1'))).toEqual(ALL);
    expect(await readsOf(() => coldInstance().getScreens('t1'))).toEqual(INDEXED);
  });

  it('sem carimbo não cria o documento: o escritório excluído não volta', async () => {
    const { state, coldInstance, readsOf } = office();
    state.stamp = null;
    expect(await readsOf(() => coldInstance().getScreens('t1'))).toEqual(ALL);
    expect(state.stamp).toBeNull();
  });

  it('acima do teto não há índice, e a resposta é a mesma', async () => {
    const { state, coldInstance } = office();
    state.lookupDefinitions = { big: { label: 'x'.repeat(SCHEMA_INDEX_MAX_BYTES) } };
    expect((await coldInstance().getLookups('t1'))[0].label).toHaveLength(SCHEMA_INDEX_MAX_BYTES);
    expect(state.writes).toBe(0);
  });

  it('a falha ao guardar não derruba a carga', async () => {
    const { state, coldInstance } = office();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    state.failTransaction = true;
    expect(await coldInstance().getScreens('t1')).toHaveLength(1);
    expect(warn).toHaveBeenCalledOnce();
  });
});
