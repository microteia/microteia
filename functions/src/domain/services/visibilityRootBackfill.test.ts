import { beforeEach, describe, expect, it } from 'vitest';
import { createSchemaContext } from '../schema/pathResolver';
import type { SchemaContext, SchemaScreen } from '../schema/pathResolver';
import {
  VISIBILITY_ROOT_ROUND_SIZE,
  VISIBILITY_ROOT_STALL_MS,
  reconcileVisibilityRoots,
  runVisibilityRootRound,
  type IVisibilityRootRepository,
  type VisibilityRootDeps,
  type VisibilityRootJob,
  type VisibilityRootRecord,
} from './visibilityRootBackfill';

/**
 * O carimbo da raiz nos registros que já existiam quando a tela passou a herdar (#66). O que estes
 * testes provam: a passada começa sozinha quando a declaração aparece ou muda, carimba o que diverge
 * (e só isso), segue página a página, e para quando a declaração mudou no meio.
 */

const screen = (memberVisibility: SchemaScreen['memberVisibility']): SchemaScreen => ({
  id: 'notas',
  titleSingular: 'Nota',
  titleFieldKey: 'numero',
  fields: [
    { key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'cliente', label: 'Cliente', type: 'reference', refEntity: 'clientes', required: false, order: 1, origin: 'design' },
  ],
  memberVisibility,
});

const HERDA = { userFields: [], inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' };

class MemoryRepository implements IVisibilityRootRepository {
  records = new Map<string, Record<string, unknown>>();
  jobs = new Map<string, VisibilityRootJob>();
  writes: { id: string; value: string | null }[] = [];

  async scanPage(_tenantId: string, _collection: string, afterId: string | null, limit: number): Promise<VisibilityRootRecord[]> {
    return [...this.records.keys()].sort()
      .filter((id) => afterId === null || id > afterId)
      .slice(0, limit)
      .map((id) => ({ id, data: { ...this.records.get(id) }, version: '1:0' }));
  }

  async writeRoot(_tenantId: string, _collection: string, record: VisibilityRootRecord, value: string | null): Promise<boolean> {
    const data = { ...this.records.get(record.id) };
    if (value === null) delete data.visibilityRoot;
    else data.visibilityRoot = value;
    this.records.set(record.id, data);
    this.writes.push({ id: record.id, value });
    return true;
  }

  async getJob(_tenantId: string, collection: string) { return this.jobs.get(collection) ?? null; }
  async listJobs() { return new Map(this.jobs); }
  async updateJob(_tenantId: string, collection: string, mutate: (current: VisibilityRootJob | null) => VisibilityRootJob | null) {
    const next = mutate(this.jobs.get(collection) ?? null);
    if (next) this.jobs.set(collection, next);
    return next;
  }
}

let repository: MemoryRepository;
let ctx: SchemaContext;
let now: number;

const deps = (): VisibilityRootDeps => ({
  repository,
  freshSchemaContext: async () => ctx,
  now: () => now,
  logger: { warn: () => undefined },
});

/** Roda as rodadas até a passada acabar — como as gravações do avanço acordariam o gatilho. */
const drain = async () => {
  for (let guard = 0; guard < 100; guard += 1) {
    const job = repository.jobs.get('notas');
    if (!job || job.status !== 'running') return;
    await runVisibilityRootRound('t1', 'notas', job.round, deps());
  }
};

beforeEach(() => {
  repository = new MemoryRepository();
  ctx = createSchemaContext([screen(HERDA)]);
  now = 1_000_000;
});

describe('o backfill do carimbo da raiz', () => {
  it('a declaração nova põe a passada em marcha, e a passada carimba o que diverge', async () => {
    repository.records.set('a', { cliente: 'A' });
    repository.records.set('b', { cliente: 'B', visibilityRoot: 'B' });
    repository.records.set('c', { cliente: 'C', visibilityRoot: 'antigo' });
    repository.records.set('d', { visibilityRoot: 'sobra' });
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(1);
    await drain();
    expect(repository.writes).toEqual([{ id: 'a', value: 'A' }, { id: 'c', value: 'C' }, { id: 'd', value: null }]);
    expect(repository.jobs.get('notas')).toMatchObject({ status: 'done', processed: 4, written: 3 });
  });

  it('segue página a página, sem perder nem repetir registro', async () => {
    const total = VISIBILITY_ROOT_ROUND_SIZE * 2 + 5;
    for (let index = 0; index < total; index += 1) repository.records.set(`r${String(index).padStart(4, '0')}`, { cliente: 'A' });
    await reconcileVisibilityRoots('t1', deps());
    await drain();
    expect(repository.writes).toHaveLength(total);
    expect(new Set(repository.writes.map((write) => write.id)).size).toBe(total);
  });

  it('a mesma declaração não recomeça; a que muda, sim', async () => {
    repository.records.set('a', { cliente: 'A' });
    await reconcileVisibilityRoots('t1', deps());
    await drain();
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(0);
    ctx = createSchemaContext([screen({ ...HERDA, rootCollection: 'outra' })]);
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(1);
    expect(repository.jobs.get('notas')).toMatchObject({ status: 'running', round: 0, cursor: null });
  });

  it('a rodada de uma declaração que mudou no meio não carimba pela regra velha', async () => {
    repository.records.set('a', { cliente: 'A' });
    await reconcileVisibilityRoots('t1', deps());
    ctx = createSchemaContext([screen({ userFields: ['responsavel'] })]);
    await runVisibilityRootRound('t1', 'notas', 0, deps());
    expect(repository.writes).toEqual([]);
  });

  it('a entrega repetida de uma rodada já feita não faz nada', async () => {
    repository.records.set('a', { cliente: 'A' });
    await reconcileVisibilityRoots('t1', deps());
    await runVisibilityRootRound('t1', 'notas', 0, deps());
    await runVisibilityRootRound('t1', 'notas', 0, deps());
    expect(repository.writes).toHaveLength(1);
  });

  it('o job parado é acordado pela conferência', async () => {
    repository.jobs.set('notas', {
      signature: 'cliente>clientes', status: 'running', cursor: null, round: 3, touchedAt: now, processed: 0, written: 0,
    });
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(0);
    now += VISIBILITY_ROOT_STALL_MS + 1;
    expect(await reconcileVisibilityRoots('t1', deps())).toBe(1);
    expect(repository.jobs.get('notas')).toMatchObject({ round: 3, touchedAt: now });
  });
});
