import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../entities/entitySchemas';
import type { SchemaScreen } from '../schema/pathResolver';
import type { IRollupRepository, RollupGroupRef } from '../repositories/IRollupRepository';
import type { RollupSpec } from '../schema/rollupSpec';
import { fakeScreenProvider } from '../repositories/fakeScreenProvider';
import { recountRollupsForRecordChange, rollupGroupRef } from './recountRollups';

const field = (key: string, type: FieldDefinition['type']): FieldDefinition => ({
  key, label: key, type, required: false, order: 0, origin: 'design',
});

const byMonth: RollupSpec = {
  name: 'by-month',
  groupBy: ['account', 'period'],
  measures: [{ key: 'debit', op: 'sum', field: 'debit' }, { key: 'lines', op: 'count' }],
};

const screens: SchemaScreen[] = [{
  id: 'lines',
  titleSingular: 'Line',
  titleFieldKey: 'account',
  fields: [field('account', 'select'), field('period', 'text'), field('debit', 'currency')],
  rollups: [byMonth],
}];

interface Recount { group: RollupGroupRef; filters: unknown; pass?: number }

const harness = (schema: SchemaScreen[] = screens) => {
  const recounts: Recount[] = [];
  const repository: IRollupRepository = {
    recountGroup: async (_tenantId, group, filters, _measures, pass) => {
      recounts.push({ group, filters, pass });
      return 'written';
    },
    passesOf: async () => new Map(),
    listGroups: async () => [],
    deleteGroups: async () => undefined,
  };
  return { recounts, deps: { screenProvider: fakeScreenProvider(schema), rollupRepository: repository } };
};

const line = { account: '1.1', period: '2026-03', debit: 100 };

describe('recountRollupsForRecordChange', () => {
  it('reconta o grupo do registro criado, pelas igualdades das chaves', async () => {
    const { recounts, deps } = harness();
    await recountRollupsForRecordChange('t1', 'lines', null, line, deps);
    expect(recounts).toHaveLength(1);
    expect(recounts[0].filters).toEqual([{ path: 'account', value: '1.1' }, { path: 'period', value: '2026-03' }]);
    expect(recounts[0].group).toMatchObject({ collection: 'lines', rollup: 'by-month', values: ['1.1', '2026-03'] });
    expect(recounts[0].pass).toBeUndefined();
  });

  it('o registro que muda de mês reconta os dois meses', async () => {
    const { recounts, deps } = harness();
    await recountRollupsForRecordChange('t1', 'lines', line, { ...line, period: '2026-04' }, deps);
    expect(recounts.map((recount) => recount.group.values)).toEqual([['1.1', '2026-03'], ['1.1', '2026-04']]);
  });

  it('coleção sem rollup não reconta nada', async () => {
    const { recounts, deps } = harness([{ ...screens[0], rollups: [] }]);
    expect(await recountRollupsForRecordChange('t1', 'lines', null, line, deps)).toBe(0);
    expect(recounts).toEqual([]);
  });

  it('a falha da recontagem sobe — o gatilho tem retry', async () => {
    const { deps } = harness();
    deps.rollupRepository.recountGroup = async () => {
      throw new Error('deadline');
    };
    await expect(recountRollupsForRecordChange('t1', 'lines', null, line, deps)).rejects.toThrow('deadline');
  });
});

describe('rollupGroupRef', () => {
  it('o id é estável e separa coleção, rollup, declaração e valores', () => {
    const id = rollupGroupRef('lines', byMonth, ['1.1', '2026-03']).id;
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    expect(rollupGroupRef('lines', byMonth, ['1.1', '2026-03']).id).toBe(id);
    expect(rollupGroupRef('other', byMonth, ['1.1', '2026-03']).id).not.toBe(id);
    expect(rollupGroupRef('lines', { ...byMonth, measures: [{ key: 'lines', op: 'count' }] }, ['1.1', '2026-03']).id).not.toBe(id);
    expect(rollupGroupRef('lines', byMonth, ['1.1', '2026-04']).id).not.toBe(id);
  });

  it('o texto "5" e o número 5 são grupos diferentes, como no banco', () => {
    expect(rollupGroupRef('lines', byMonth, ['5', 'x']).id).not.toBe(rollupGroupRef('lines', byMonth, [5, 'x']).id);
  });

  it('um valor com barra não quebra o id', () => {
    expect(rollupGroupRef('lines', byMonth, ['a/b', 'x']).id).not.toContain('/');
  });
});
