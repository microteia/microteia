import { beforeEach, describe, expect, it } from 'vitest';
import { createSchemaContext } from '../schema/pathResolver';
import type { SchemaContext, SchemaScreen } from '../schema/pathResolver';
import {
  VISIBILITY_ROOT_ROUND_SIZE,
  VISIBILITY_ROOT_STALL_MS,
  propagateVisibilityRootOnWrite,
  reconcileVisibilityRoots,
  runVisibilityRootRound,
  type IVisibilityRootRepository,
  type VisibilityRootDeps,
  type VisibilityRootJob,
  type VisibilityRootRecord,
} from './visibilityRootBackfill';

/**
 * A raiz herdada mantida pelo servidor (#66, #71): a resolução das cadeias gravada na tela, a passada
 * sobre os registros que já existiam (direta e pela fonte), e a propagação quando um registro muda de
 * raiz — descendo a cadeia pelos próprios carimbos.
 */

const ref = (key: string, refEntity: string) => ({ key, label: key, type: 'reference' as const, refEntity, required: false, order: 1, origin: 'design' as const });
const screen = (id: string, fields: SchemaScreen['fields'], memberVisibility: SchemaScreen['memberVisibility'], parentFieldKey?: string): SchemaScreen => ({
  id, titleSingular: id, titleFieldKey: 'nome',
  fields: [{ key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' }, ...fields],
  memberVisibility,
  ...(parentFieldKey ? { parentFieldKey } : {}),
});

const empresas = screen('empresas', [ref('responsavel', 'members')], { userFields: ['responsavel'] });
const lotes = screen('lotes', [ref('empresa', 'empresas')], { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' });
/** Como a instalação a grava: só o salto imediato — a cadeia é do servidor. */
const lancamentosInstalados = screen('lancamentos', [ref('lote', 'lotes')], { userFields: [], inheritFrom: 'parent', rootField: 'lote', rootCollection: 'lotes' }, 'lote');
const lancamentosResolvidos = screen('lancamentos', [ref('lote', 'lotes')], {
  userFields: [], inheritFrom: 'parent', rootField: 'lote', rootCollection: 'empresas', viaCollection: 'lotes',
}, 'lote');

class MemoryRepository implements IVisibilityRootRepository {
  collections = new Map<string, Map<string, Record<string, unknown>>>();
  jobs = new Map<string, VisibilityRootJob>();
  writes: { collection: string; id: string; value: string | null }[] = [];
  screenWrites: { collection: string; value: Record<string, unknown> }[] = [];

  put(collection: string, id: string, data: Record<string, unknown>) {
    if (!this.collections.has(collection)) this.collections.set(collection, new Map());
    this.collections.get(collection)?.set(id, data);
  }

  private page(collection: string, filter: (data: Record<string, unknown>) => boolean, afterId: string | null, limit: number): VisibilityRootRecord[] {
    const rows = this.collections.get(collection) ?? new Map();
    return [...rows.keys()].sort()
      .filter((id) => (afterId === null || id > afterId) && filter(rows.get(id)))
      .slice(0, limit)
      .map((id) => ({ id, data: { ...rows.get(id) }, version: '1:0' }));
  }

  async scanPage(_t: string, collection: string, afterId: string | null, limit: number) { return this.page(collection, () => true, afterId, limit); }
  async scanByReference(_t: string, collection: string, field: string, value: string, afterId: string | null, limit: number) {
    return this.page(collection, (data) => data[field] === value, afterId, limit);
  }
  async storedRoots(_t: string, collection: string, ids: readonly string[]) {
    return new Map(ids.map((id) => {
      const value = this.collections.get(collection)?.get(id)?.visibilityRoot;
      return [id, typeof value === 'string' ? value : null] as const;
    }));
  }
  async writeRoot(_t: string, collection: string, record: VisibilityRootRecord, value: string | null) {
    const data = { ...this.collections.get(collection)?.get(record.id) };
    if (value === null) delete data.visibilityRoot;
    else data.visibilityRoot = value;
    this.put(collection, record.id, data);
    this.writes.push({ collection, id: record.id, value });
    return true;
  }
  async writeScreenVisibility(_t: string, collection: string, value: Record<string, unknown>) { this.screenWrites.push({ collection, value }); }
  async getJob(_t: string, jobId: string) { return this.jobs.get(jobId) ?? null; }
  async listJobs() { return new Map(this.jobs); }
  async updateJob(_t: string, jobId: string, mutate: (current: VisibilityRootJob | null) => VisibilityRootJob | 'delete' | null) {
    const next = mutate(this.jobs.get(jobId) ?? null);
    if (next === 'delete') {
      this.jobs.delete(jobId);
      return null;
    }
    if (next) this.jobs.set(jobId, next);
    return next;
  }
}

let repository: MemoryRepository;
let ctx: SchemaContext;
let now: number;

const deps = (): VisibilityRootDeps => ({
  repository,
  schemaContext: async () => ctx,
  freshSchemaContext: async () => ctx,
  now: () => now,
  logger: { warn: () => undefined },
});

/** Roda as rodadas até não sobrar job — e, como o gatilho de gravação faria, propaga cada carimbo gravado. */
const drain = async () => {
  for (let guard = 0; guard < 200; guard += 1) {
    const running = [...repository.jobs.entries()].find(([, job]) => job.status === 'running');
    if (!running) return;
    const before = repository.writes.length;
    const snapshot = new Map([...repository.collections].map(([name, rows]) => [name, new Map([...rows].map(([id, data]) => [id, { ...data }]))]));
    await runVisibilityRootRound('t1', running[0], running[1].round, deps());
    for (const write of repository.writes.slice(before)) {
      await propagateVisibilityRootOnWrite('t1', write.collection, write.id,
        snapshot.get(write.collection)?.get(write.id) ?? null, repository.collections.get(write.collection)?.get(write.id) ?? null, deps());
    }
  }
};

beforeEach(() => {
  repository = new MemoryRepository();
  ctx = createSchemaContext([empresas, lotes]);
  now = 1_000_000;
});

describe('a passada direta', () => {
  it('a declaração nova põe a passada em marcha, e ela carimba o que diverge', async () => {
    repository.put('lotes', 'a', { empresa: 'A' });
    repository.put('lotes', 'b', { empresa: 'B', visibilityRoot: 'B' });
    repository.put('lotes', 'c', { empresa: 'C', visibilityRoot: 'antigo' });
    repository.put('lotes', 'd', { visibilityRoot: 'sobra' });
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(1);
    await drain();
    expect(repository.writes).toEqual([
      { collection: 'lotes', id: 'a', value: 'A' }, { collection: 'lotes', id: 'c', value: 'C' }, { collection: 'lotes', id: 'd', value: null },
    ]);
  });

  it('segue página a página, sem perder nem repetir registro', async () => {
    const total = VISIBILITY_ROOT_ROUND_SIZE * 2 + 5;
    for (let index = 0; index < total; index += 1) repository.put('lotes', `r${String(index).padStart(4, '0')}`, { empresa: 'A' });
    await reconcileVisibilityRoots('t1', deps());
    await drain();
    expect(new Set(repository.writes.map((write) => write.id)).size).toBe(total);
  });

  it('a mesma declaração não recomeça; a rodada de uma declaração que mudou não carimba; a entrega repetida não faz nada', async () => {
    repository.put('lotes', 'a', { empresa: 'A' });
    await reconcileVisibilityRoots('t1', deps());
    await runVisibilityRootRound('t1', 'lotes', 0, deps());
    await runVisibilityRootRound('t1', 'lotes', 0, deps());
    expect(repository.writes).toHaveLength(1);
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(0);
    repository.put('lotes', 'b', { empresa: 'B' });
    await reconcileVisibilityRoots('t1', deps());
    ctx = createSchemaContext([empresas, screen('lotes', [ref('empresa', 'empresas')], { userFields: ['responsavel'] })]);
    await drain();
    expect(repository.writes).toHaveLength(1);
  });

  it('o job parado é acordado pela conferência', async () => {
    repository.jobs.set('lotes', { kind: 'backfill', signature: 'empresa>empresas', status: 'running', cursor: null, round: 3, touchedAt: now, processed: 0, written: 0 });
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(0);
    now += VISIBILITY_ROOT_STALL_MS + 1;
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(1);
  });
});

describe('a cadeia (#71)', () => {
  it('o servidor resolve a cadeia até a raiz última e grava na tela — a passada espera a tela regravada', async () => {
    ctx = createSchemaContext([empresas, lotes, lancamentosInstalados]);
    await reconcileVisibilityRoots('t1', deps());
    expect(repository.screenWrites).toEqual([{
      collection: 'lancamentos',
      value: { userFields: [], inheritFrom: 'parent', rootField: 'lote', rootCollection: 'empresas', viaCollection: 'lotes' },
    }]);
    expect(repository.jobs.has('lancamentos')).toBe(false);
  });

  it('a cadeia que não resolve (ciclo) tira a raiz da tela, e ela fecha', async () => {
    const a = screen('a', [ref('b', 'b')], { userFields: [], inheritFrom: { field: 'b' }, rootField: 'b', rootCollection: 'b' });
    const b = screen('b', [ref('a', 'a')], { userFields: [], inheritFrom: { field: 'a' }, rootField: 'a', rootCollection: 'a' });
    ctx = createSchemaContext([a, b]);
    await reconcileVisibilityRoots('t1', deps());
    expect(repository.screenWrites.map((write) => write.value)).toEqual([
      { userFields: [], inheritFrom: { field: 'b' } }, { userFields: [], inheritFrom: { field: 'a' } },
    ]);
  });

  it('a passada da cadeia copia o carimbo da fonte; a fonte carimbada depois desce pela propagação', async () => {
    ctx = createSchemaContext([empresas, lotes, lancamentosResolvidos]);
    repository.put('lotes', 'L1', { empresa: 'E1' });
    repository.put('lancamentos', 'x1', { lote: 'L1' });
    repository.put('lancamentos', 'x2', { lote: 'L1' });
    await reconcileVisibilityRoots('t1', deps());
    await drain();
    expect(repository.collections.get('lotes')?.get('L1')?.visibilityRoot).toBe('E1');
    expect(repository.collections.get('lancamentos')?.get('x1')?.visibilityRoot).toBe('E1');
    expect(repository.collections.get('lancamentos')?.get('x2')?.visibilityRoot).toBe('E1');
    expect(repository.jobs.size).toBe(2);
    expect([...repository.jobs.values()].every((job) => job.status === 'done')).toBe(true);
  });

  it('mover o lote para outra empresa leva os lançamentos dele junto', async () => {
    ctx = createSchemaContext([empresas, lotes, lancamentosResolvidos]);
    repository.put('lotes', 'L1', { empresa: 'E2', visibilityRoot: 'E2' });
    repository.put('lancamentos', 'x1', { lote: 'L1', visibilityRoot: 'E1' });
    repository.put('lancamentos', 'y1', { lote: 'L9', visibilityRoot: 'E1' });
    expect(await propagateVisibilityRootOnWrite('t1', 'lotes', 'L1', { empresa: 'E1', visibilityRoot: 'E1' }, { empresa: 'E2', visibilityRoot: 'E2' }, deps())).toBe(true);
    await drain();
    expect(repository.collections.get('lancamentos')?.get('x1')?.visibilityRoot).toBe('E2');
    expect(repository.collections.get('lancamentos')?.get('y1')?.visibilityRoot).toBe('E1');
    expect(repository.jobs.size).toBe(0);
  });

  it('a gravação que não muda o carimbo, ou de coleção sem dependente, não abre job', async () => {
    ctx = createSchemaContext([empresas, lotes, lancamentosResolvidos]);
    expect(await propagateVisibilityRootOnWrite('t1', 'lotes', 'L1', { visibilityRoot: 'E1', nome: 'a' }, { visibilityRoot: 'E1', nome: 'b' }, deps())).toBe(false);
    expect(await propagateVisibilityRootOnWrite('t1', 'lancamentos', 'x1', { visibilityRoot: 'E1' }, { visibilityRoot: 'E2' }, deps())).toBe(false);
    expect(repository.jobs.size).toBe(0);
  });
});
