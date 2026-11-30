import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../entities/entitySchemas';
import type { SchemaScreen } from '../schema/pathResolver';
import { createSchemaContext } from '../schema/pathResolver';
import type { AggregateBackfillState } from '../schema/aggregateBackfill';
import type { IRollupRepository, RollupStoredGroup } from '../repositories/IRollupRepository';
import type { RollupSpec } from '../schema/rollupSpec';
import { rollupSignature } from '../schema/rollupSpec';
import type { RollupBackfillDeps } from './rollupBackfill';
import {
  planRollupBackfill,
  reconcileRollupBackfills,
  ROLLUP_BACKFILL_PAGE_SIZE,
  ROLLUP_TOMBSTONE_TTL_MS,
  runRollupBackfillRound,
} from './rollupBackfill';
import { rollupGroupRef, rollupSignatureHash } from './recountRollups';

const field = (key: string, type: FieldDefinition['type']): FieldDefinition => ({
  key, label: key, type, required: false, order: 0, origin: 'design',
});

const byAccount: RollupSpec = {
  name: 'by-account',
  groupBy: ['account'],
  measures: [{ key: 'debit', op: 'sum', field: 'debit' }],
};

const screenWith = (rollups: RollupSpec[]): SchemaScreen => ({
  id: 'lines',
  titleSingular: 'Line',
  titleFieldKey: 'account',
  fields: [field('account', 'select'), field('debit', 'currency')],
  rollups,
});

const NOW = 1_800_000_000_000;

const harness = (records: Array<{ id: string; data: Record<string, unknown> }>, rollups: RollupSpec[]) => {
  let schema = [screenWith(rollups)];
  const jobs = new Map<string, AggregateBackfillState>();
  const groups = new Map<string, RollupStoredGroup & { pass: number | null }>();
  const recounts: Array<{ id: string; pass?: number }> = [];

  const rollupRepository: IRollupRepository = {
    recountGroup: async (_tenantId, group, _filters, _measures, pass) => {
      recounts.push({ id: group.id, pass });
      groups.set(group.id, {
        id: group.id, rollup: group.rollup, signatureHash: group.signatureHash, empty: false, asOfMs: NOW, pass: pass ?? null,
      });
      return 'written';
    },
    passesOf: async (_tenantId, ids) => new Map(ids.map((id) => [id, groups.get(id)?.pass ?? null])),
    listGroups: async (_tenantId, _collection, afterId, limit) =>
      [...groups.values()].sort((a, b) => a.id.localeCompare(b.id)).filter((group) => !afterId || group.id > afterId).slice(0, limit),
    deleteGroups: async (_tenantId, ids) => {
      for (const id of ids) groups.delete(id);
    },
  };

  const deps: RollupBackfillDeps = {
    jobRepository: {
      listStates: async () => new Map(jobs),
      update: async (_tenantId, table, mutate) => {
        const next = mutate(jobs.get(table) ?? null);
        if (next) jobs.set(table, next);
        return next;
      },
      listParents: async (_tenantId, _collection, afterId, limit) =>
        records.filter((record) => !afterId || record.id > afterId).slice(0, limit),
    },
    rollupRepository,
    freshSchemaContext: async () => createSchemaContext(schema),
    now: () => NOW,
  };

  const drain = async (): Promise<AggregateBackfillState | undefined> => {
    for (let round = 0; round < 50 && jobs.get('lines')?.status === 'running'; round += 1) {
      await runRollupBackfillRound('t1', 'lines', deps);
    }
    return jobs.get('lines');
  };

  return {
    deps, jobs, groups, recounts, drain,
    redeclare: (next: RollupSpec[]) => {
      schema = [screenWith(next)];
    },
  };
};

const record = (id: string, account: unknown, debit = 10) => ({ id, data: { account, debit } });

describe('preenchimento dos rollups', () => {
  it('declarar numa coleção povoada reconta cada grupo uma vez e termina com o rollup preenchido', async () => {
    const h = harness([record('r1', 'a'), record('r2', 'b'), record('r3', 'a')], [byAccount]);
    expect(await reconcileRollupBackfills('t1', h.deps)).toBe(1);

    const done = await h.drain();
    expect(done?.status).toBe('done');
    expect(done?.reconciled).toEqual({ 'by-account': rollupSignature(byAccount) });
    expect(h.recounts.map((recount) => recount.id).sort()).toEqual([
      rollupGroupRef('lines', byAccount, ['a']).id,
      rollupGroupRef('lines', byAccount, ['b']).id,
    ].sort());
    expect(h.recounts.every((recount) => recount.pass === done?.generation)).toBe(true);
  });

  it('o grupo já recontado nesta passada não é recontado de novo na página seguinte', async () => {
    const records = Array.from({ length: ROLLUP_BACKFILL_PAGE_SIZE + 5 }, (_, index) =>
      record(`r${String(index).padStart(4, '0')}`, 'a'));
    const h = harness(records, [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect(h.recounts).toHaveLength(1);
  });

  it('conta o registro que ficou fora por ter a chave do grupo vazia', async () => {
    const h = harness([record('r1', 'a'), record('r2', ''), record('r3', null)], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    expect((await h.drain())?.truncated).toBe(2);
  });

  it('conferir de novo, sem nada mudado, não abre passada', async () => {
    const h = harness([record('r1', 'a')], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect(await reconcileRollupBackfills('t1', h.deps)).toBe(0);
  });

  it('tirar o rollup da tela apaga os grupos dele', async () => {
    const h = harness([record('r1', 'a')], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect(h.groups.size).toBe(1);

    h.redeclare([]);
    expect(await reconcileRollupBackfills('t1', h.deps)).toBe(1);
    const done = await h.drain();
    expect(done?.status).toBe('done');
    expect(done?.reconciled).toEqual({});
    expect(h.groups.size).toBe(0);
  });

  it('mudar a declaração reconta com a assinatura nova e apaga os grupos da antiga', async () => {
    const h = harness([record('r1', 'a')], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();

    const withCount: RollupSpec = { ...byAccount, measures: [...byAccount.measures, { key: 'n', op: 'count' }] };
    h.redeclare([withCount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect([...h.groups.values()].map((group) => group.signatureHash)).toEqual([rollupSignatureHash(withCount)]);
  });

  it('a lápide velha de um grupo vazio sai na limpeza; a recente fica', async () => {
    const h = harness([], [byAccount]);
    const signatureHash = rollupSignatureHash(byAccount);
    h.groups.set('old', { id: 'old', rollup: 'by-account', signatureHash, empty: true, asOfMs: NOW - ROLLUP_TOMBSTONE_TTL_MS - 1, pass: null });
    h.groups.set('new', { id: 'new', rollup: 'by-account', signatureHash, empty: true, asOfMs: NOW - 1000, pass: null });
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect([...h.groups.keys()]).toEqual(['new']);
  });
});

describe('planRollupBackfill', () => {
  it('o "esquecer" de um rollup removido vira uma passada só de limpeza', () => {
    const state = {
      status: 'done', pending: {}, reconciled: { gone: 'sig' }, generation: 2, round: 0, cursor: null, leaseUntil: null,
      touchedAt: NOW, attempts: 0, processed: 0, written: 0, truncated: 0, failed: 0, failedIds: [], blocked: [],
    } satisfies AggregateBackfillState;
    expect(planRollupBackfill({}, state, NOW)).toEqual({ kind: 'start', pending: {}, reconciled: {} });
  });
});
