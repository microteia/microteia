import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../entities/entitySchemas';
import type { SchemaScreen } from '../schema/pathResolver';
import type { RollupSpec } from '../schema/rollupSpec';
import { fakeScreenProvider } from '../repositories/fakeScreenProvider';
import { fakeRollupRepository } from '../repositories/fakeRollupRepository';
import {
  applyRollupLedger,
  contributionOf,
  ledgerIgnoresWrite,
  rollupGroupId,
  rollupLedgerTarget,
  updateRollupsForRecordChange,
} from './rollupLedger';

const field = (key: string, type: FieldDefinition['type']): FieldDefinition => ({
  key, label: key, type, required: false, order: 0, origin: 'design',
});

const byMonth: RollupSpec = {
  name: 'by-month',
  groupBy: ['account', 'period'],
  where: [{ field: 'status', equals: 'posted' }],
  measures: [{ key: 'debit', op: 'sum', field: 'debit' }, { key: 'lines', op: 'count' }],
};
const target = rollupLedgerTarget('lines', byMonth);

const screens: SchemaScreen[] = [{
  id: 'lines',
  titleSingular: 'Line',
  titleFieldKey: 'account',
  fields: [field('account', 'select'), field('period', 'text'), field('debit', 'currency'), field('status', 'text')],
  rollups: [byMonth],
}];

const line = (period: string, debit: number, extra: Record<string, unknown> = {}) =>
  ({ account: '1.1', period, debit, status: 'posted', ...extra });

const harness = () => {
  const records = new Map<string, Record<string, unknown>>();
  const fake = fakeRollupRepository(records);
  const deps = { screenProvider: fakeScreenProvider(screens), rollupRepository: fake.repository };
  /** Grava o registro e entrega o evento, como o gatilho. */
  const write = async (id: string, data: Record<string, unknown> | null) => {
    const before = records.get(id) ?? null;
    if (data) records.set(id, data);
    else records.delete(id);
    await updateRollupsForRecordChange('t1', 'lines', id, before, data, deps);
    return { before, after: data };
  };
  return { records, fake, deps, write };
};

describe('o razão dos rollups', () => {
  it('criar, mudar de mês e excluir levam os grupos ao número exato', async () => {
    const h = harness();
    await h.write('a', line('2026-03', 10.25));
    await h.write('b', line('2026-03', 0.1));
    await h.write('c', line('2026-03', 0.2));
    expect(h.fake.groupsOf('by-month')['1.1|2026-03']).toEqual({ debit: 10.55, lines: 3, count: 3 });

    await h.write('a', line('2026-04', 10.25));
    expect(h.fake.groupsOf('by-month')).toEqual({
      '1.1|2026-03': { debit: 0.3, lines: 2, count: 2 },
      '1.1|2026-04': { debit: 10.25, lines: 1, count: 1 },
    });

    await h.write('a', null);
    expect(h.fake.groupsOf('by-month')['1.1|2026-04']).toBeUndefined();
    expect(h.fake.contributions.size).toBe(2);
  });

  it('a entrega DUPLICADA não soma duas vezes: o razão já igual ao registro não muda nada', async () => {
    const h = harness();
    const event = await h.write('a', line('2026-03', 100));
    for (let i = 0; i < 3; i += 1) {
      await updateRollupsForRecordChange('t1', 'lines', 'a', event.before, event.after, h.deps);
    }
    expect(h.fake.groupsOf('by-month')['1.1|2026-03']).toEqual({ debit: 100, lines: 1, count: 1 });
  });

  it('eventos FORA DE ORDEM terminam no estado do registro, não no do último evento', async () => {
    const h = harness();
    const first = await h.write('a', line('2026-03', 100));
    const second = await h.write('a', line('2026-04', 100));
    // O evento da primeira gravação chega depois do da segunda: o razão parte do registro como está agora.
    await updateRollupsForRecordChange('t1', 'lines', 'a', first.before, first.after, h.deps);
    void second;
    expect(h.fake.groupsOf('by-month')).toEqual({ '1.1|2026-04': { debit: 100, lines: 1, count: 1 } });
  });

  it('sair da condição ou ficar com a chave vazia tira o registro do grupo', async () => {
    const h = harness();
    await h.write('a', line('2026-03', 5));
    await h.write('b', line('2026-03', 7));
    await h.write('a', line('2026-03', 5, { status: 'draft' }));
    await h.write('b', line('', 7));
    expect(h.fake.groupsOf('by-month')).toEqual({});
    expect(h.fake.contributions.size).toBe(0);
  });

  it('a gravação que não mexe em grupo nem em medida não abre transação', async () => {
    const h = harness();
    await h.write('a', line('2026-03', 5));
    const before = h.fake.transactions.length;
    await h.write('a', line('2026-03', 5, { memo: 'só a descrição' }));
    expect(h.fake.transactions.length).toBe(before);
  });

  it('número gravado como texto não entra na soma — só na contagem', () => {
    expect(contributionOf(target, line('2026-03', '12' as unknown as number))?.values).toEqual({ debit: 0, lines: 1 });
  });

  it('uma página inteira numa transação: idempotente, e o id do grupo é o mesmo do motor vivo', async () => {
    const h = harness();
    for (let i = 0; i < 5; i += 1) h.records.set(`r${i}`, line('2026-03', 2));
    const ids = [...h.records.keys()];
    await applyRollupLedger(h.fake.repository, 't1', target, ids);
    await applyRollupLedger(h.fake.repository, 't1', target, ids);
    expect(h.fake.groupsOf('by-month')['1.1|2026-03']).toEqual({ debit: 10, lines: 5, count: 5 });
    expect([...h.fake.groups.keys()]).toEqual([rollupGroupId(target, ['1.1', '2026-03'])]);
  });
});

describe('a identidade', () => {
  it('o id do grupo é estável e separa coleção, rollup, declaração e valores', () => {
    const id = rollupGroupId(target, ['1.1', '2026-03']);
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    expect(rollupGroupId(rollupLedgerTarget('other', byMonth), ['1.1', '2026-03'])).not.toBe(id);
    expect(rollupGroupId(rollupLedgerTarget('lines', { ...byMonth, measures: [{ key: 'lines', op: 'count' }] }), ['1.1', '2026-03'])).not.toBe(id);
    expect(rollupGroupId(target, ['1.1', '2026-04'])).not.toBe(id);
    expect(rollupGroupId(target, ['5', 'x'])).not.toBe(rollupGroupId(target, [5, 'x']));
  });
});

describe('vários rollups na mesma gravação (#104)', () => {
  const byAccount: RollupSpec = { name: 'by-account', groupBy: ['account'], measures: [{ key: 'debit', op: 'sum', field: 'debit' }] };
  const twoRollups: SchemaScreen[] = [{ ...screens[0], rollups: [byMonth, byAccount] }];

  const setup = (failOn: Set<string>) => {
    const records = new Map<string, Record<string, unknown>>();
    const fake = fakeRollupRepository(records);
    const started: string[] = [];
    const repository = {
      ...fake.repository,
      applyLedger: async (...args: Parameters<typeof fake.repository.applyLedger>) => {
        started.push(args[1].rollup.name);
        // Cede a vez antes de gravar: em série, o segundo só começaria depois de o primeiro terminar.
        await Promise.resolve();
        expect(started).toHaveLength(2);
        if (failOn.has(args[1].rollup.name)) throw new Error(`falhou ${args[1].rollup.name}`);
        return fake.repository.applyLedger(...args);
      },
    };
    return { records, fake, deps: { screenProvider: fakeScreenProvider(twoRollups), rollupRepository: repository } };
  };

  it('as transações correm juntas, e o número de rollups tocados volta', async () => {
    const h = setup(new Set());
    h.records.set('a', line('2026-03', 10));
    expect(await updateRollupsForRecordChange('t1', 'lines', 'a', null, line('2026-03', 10), h.deps)).toBe(2);
    expect(h.fake.groupsOf('by-account')['1.1']).toEqual({ debit: 10, count: 1 });
    expect(h.fake.groupsOf('by-month')['1.1|2026-03']).toEqual({ debit: 10, lines: 1, count: 1 });
  });

  it('a falha de um não desfaz o outro e sobe para o retry, que só completa o que faltou', async () => {
    const failing = setup(new Set(['by-month']));
    failing.records.set('a', line('2026-03', 10));
    await expect(updateRollupsForRecordChange('t1', 'lines', 'a', null, line('2026-03', 10), failing.deps))
      .rejects.toThrow('falhou by-month');
    expect(failing.fake.groupsOf('by-account')['1.1']).toEqual({ debit: 10, count: 1 });
    expect(failing.fake.groupsOf('by-month')).toEqual({});

    const retry = { ...failing.deps, rollupRepository: failing.fake.repository };
    await updateRollupsForRecordChange('t1', 'lines', 'a', null, line('2026-03', 10), retry);
    expect(failing.fake.groupsOf('by-account')['1.1']).toEqual({ debit: 10, count: 1 });
    expect(failing.fake.groupsOf('by-month')['1.1|2026-03']).toEqual({ debit: 10, lines: 1, count: 1 });
  });
});

describe('a raiz no grupo, numa tela que herda (#103)', () => {
  const byRoot: RollupSpec = { ...byMonth, byRoot: true };
  const inheriting: SchemaScreen[] = [{ ...screens[0], rollups: [byRoot] }];

  const setup = () => {
    const records = new Map<string, Record<string, unknown>>();
    const fake = fakeRollupRepository(records);
    const deps = { screenProvider: fakeScreenProvider(inheriting), rollupRepository: fake.repository };
    const write = async (id: string, data: Record<string, unknown> | null) => {
      const before = records.get(id) ?? null;
      if (data) records.set(id, data);
      else records.delete(id);
      // O gatilho só entrega o que `ledgerIgnoresWrite` deixa passar.
      if (!ledgerIgnoresWrite(before, data)) await updateRollupsForRecordChange('t1', 'lines', id, before, data, deps);
    };
    return { fake, write };
  };

  it('cada raiz tem o próprio grupo, e o registro sem carimbo soma no grupo sem raiz', async () => {
    const h = setup();
    await h.write('a', line('2026-03', 10, { visibilityRoot: 'A' }));
    await h.write('b', line('2026-03', 5, { visibilityRoot: 'B' }));
    await h.write('c', line('2026-03', 1));
    expect(h.fake.groupsOf('by-month')).toEqual({
      '1.1|2026-03|A': { debit: 10, lines: 1, count: 1 },
      '1.1|2026-03|B': { debit: 5, lines: 1, count: 1 },
      '1.1|2026-03|': { debit: 1, lines: 1, count: 1 },
    });
  });

  it('o carimbo que chega pelo preenchimento, ou muda pela propagação, leva a contribuição junto', async () => {
    const h = setup();
    await h.write('a', line('2026-03', 10));
    await h.write('a', line('2026-03', 10, { visibilityRoot: 'A' }));
    expect(h.fake.groupsOf('by-month')).toEqual({ '1.1|2026-03|A': { debit: 10, lines: 1, count: 1 } });

    await h.write('a', line('2026-03', 10, { visibilityRoot: 'C' }));
    expect(h.fake.groupsOf('by-month')).toEqual({ '1.1|2026-03|C': { debit: 10, lines: 1, count: 1 } });
  });

  it('só a troca da raiz faz o razão olhar uma gravação de contabilidade', () => {
    const stamped = line('2026-03', 10, { visibilityRoot: 'A' });
    expect(ledgerIgnoresWrite(stamped, { ...stamped, searchTerms: ['x'] })).toBe(true);
    expect(ledgerIgnoresWrite(stamped, { ...stamped, visibilityRoot: 'B' })).toBe(false);
    expect(ledgerIgnoresWrite(line('2026-03', 10), stamped)).toBe(false);
    expect(ledgerIgnoresWrite(stamped, { ...stamped, debit: 11 })).toBe(false);
    expect(ledgerIgnoresWrite(null, stamped)).toBe(false);
  });

  it('a raiz vai nas chaves do grupo, pelo nome do carimbo', () => {
    const contribution = contributionOf(rollupLedgerTarget('lines', byRoot), line('2026-03', 10, { visibilityRoot: 'A' }));
    expect(contribution?.keys).toEqual({ account: '1.1', period: '2026-03', visibilityRoot: 'A' });
  });
});
