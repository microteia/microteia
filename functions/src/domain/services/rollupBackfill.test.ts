import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../entities/entitySchemas';
import type { SchemaScreen } from '../schema/pathResolver';
import { createSchemaContext } from '../schema/pathResolver';
import type { AggregateBackfillState } from '../schema/aggregateBackfill';
import type { RollupSpec } from '../schema/rollupSpec';
import { rollupSignature } from '../schema/rollupSpec';
import { fakeRollupRepository } from '../repositories/fakeRollupRepository';
import type { RollupBackfillDeps } from './rollupBackfill';
import {
  planRollupBackfill,
  reconcileRollupBackfills,
  ROLLUP_BACKFILL_PAGE_SIZE,
  ROLLUP_LEDGER_CHUNK,
  runRollupBackfillRound,
} from './rollupBackfill';
import { rollupSignatureHash } from './rollupLedger';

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

const harness = (seed: Array<[string, Record<string, unknown>]>, rollups: RollupSpec[]) => {
  let schema = [screenWith(rollups)];
  const records = new Map(seed);
  const jobs = new Map<string, AggregateBackfillState>();
  const fake = fakeRollupRepository(records);

  const deps: RollupBackfillDeps = {
    jobRepository: {
      listStates: async () => new Map(jobs),
      update: async (_tenantId, table, mutate) => {
        const next = mutate(jobs.get(table) ?? null);
        if (next) jobs.set(table, next);
        return next;
      },
      listParents: async (_tenantId, _collection, afterId, limit) =>
        [...records.entries()].sort(([a], [b]) => a.localeCompare(b))
          .filter(([id]) => !afterId || id > afterId).slice(0, limit).map(([id, data]) => ({ id, data })),
    },
    rollupRepository: fake.repository,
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
    deps, fake, records, drain,
    redeclare: (next: RollupSpec[]) => {
      schema = [screenWith(next)];
    },
  };
};

const record = (id: string, account: unknown, debit = 10): [string, Record<string, unknown>] => [id, { account, debit }];

describe('preenchimento dos rollups', () => {
  it('declarar numa coleção povoada leva o razão ao estado dos registros e termina com o rollup preenchido', async () => {
    const h = harness([record('r1', 'a'), record('r2', 'b'), record('r3', 'a', 2.5)], [byAccount]);
    expect(await reconcileRollupBackfills('t1', h.deps)).toBe(1);

    const done = await h.drain();
    expect(done?.status).toBe('done');
    expect(done?.reconciled).toEqual({ 'by-account': rollupSignature(byAccount) });
    expect(h.fake.groupsOf('by-account')).toEqual({ a: { debit: 12.5, count: 2 }, b: { debit: 10, count: 1 } });
  });

  it('uma coleção maior que a página: transações de no máximo um lote, e o total exato', async () => {
    const seed = Array.from({ length: ROLLUP_BACKFILL_PAGE_SIZE + 5 }, (_, index) =>
      record(`r${String(index).padStart(4, '0')}`, 'a', 1));
    const h = harness(seed, [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect(h.fake.groupsOf('by-account').a).toEqual({ debit: ROLLUP_BACKFILL_PAGE_SIZE + 5, count: ROLLUP_BACKFILL_PAGE_SIZE + 5 });
    expect(Math.max(...h.fake.transactions.map((ids) => ids.length))).toBeLessThanOrEqual(ROLLUP_LEDGER_CHUNK);
  });

  it('o registro que o motor vivo já contou não é contado de novo pelo preenchimento', async () => {
    const h = harness([record('r1', 'a', 4)], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    await reconcileRollupBackfills('t1', h.deps);
    // Uma passada refeita (falha, reentrega) parte do mesmo razão e não muda nada.
    h.redeclare([{ ...byAccount }]);
    await runRollupBackfillRound('t1', 'lines', h.deps);
    expect(h.fake.groupsOf('by-account').a).toEqual({ debit: 4, count: 1 });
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

  it('tirar o rollup da tela apaga os grupos E as contribuições dele', async () => {
    const h = harness([record('r1', 'a')], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    expect(h.fake.groups.size).toBe(1);
    expect(h.fake.contributions.size).toBe(1);

    h.redeclare([]);
    expect(await reconcileRollupBackfills('t1', h.deps)).toBe(1);
    const done = await h.drain();
    expect(done?.status).toBe('done');
    expect(done?.reconciled).toEqual({});
    expect(h.fake.groups.size).toBe(0);
    expect(h.fake.contributions.size).toBe(0);
  });

  it('mudar a declaração refaz o razão com a assinatura nova e apaga o da antiga', async () => {
    const h = harness([record('r1', 'a'), record('r2', 'b')], [byAccount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();

    const withCount: RollupSpec = { ...byAccount, measures: [...byAccount.measures, { key: 'n', op: 'count' }] };
    h.redeclare([withCount]);
    await reconcileRollupBackfills('t1', h.deps);
    await h.drain();
    const signatures = new Set([...h.fake.groups.values(), ...h.fake.contributions.values()].map((doc) => doc.signature));
    expect([...signatures]).toEqual([rollupSignatureHash(withCount)]);
    expect(h.fake.groupsOf('by-account')).toEqual({ a: { debit: 10, n: 1, count: 1 }, b: { debit: 10, n: 1, count: 1 } });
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
