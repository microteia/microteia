import { describe, expect, it } from 'vitest';
import { addRollupForm, fromRollupsForm, toRollupsForm, withPatchedRollups } from './screenRollupsForm';
import type { RollupFieldInfo } from '../../../../../domain/schema/rollupSpec';

const fields: RollupFieldInfo[] = [
  { key: 'account', type: 'text' },
  { key: 'posted', type: 'checkbox' },
  { key: 'year', type: 'number' },
  { key: 'debit', type: 'currency' },
];

describe('o formulário dos rollups', () => {
  it('vai e volta pela declaração gravada', () => {
    const stored = [{
      name: 'by-account',
      label: 'By account',
      groupBy: ['account'],
      measures: [{ key: 'debit', op: 'sum', field: 'debit' }, { key: 'n', op: 'count' }],
      where: [{ field: 'posted', equals: true }, { field: 'year', equals: 2026 }],
    }];
    expect(fromRollupsForm(toRollupsForm(stored), fields)).toEqual(stored);
  });

  it('o valor da condição vira o tipo do campo: o banco distingue "2026" de 2026', () => {
    const [rollup] = fromRollupsForm([{
      name: 'x', label: '', groupBy: ['account'], measures: [{ key: 'n', op: 'count', field: 'debit', label: '' }],
      where: [{ field: 'posted', equals: 'false' }, { field: 'year', equals: ' 2026 ' }, { field: 'account', equals: '1.1' }],
    }], fields) ?? [];
    expect(rollup.where).toEqual([
      { field: 'posted', equals: false }, { field: 'year', equals: 2026 }, { field: 'account', equals: '1.1' },
    ]);
    expect(rollup.measures).toEqual([{ key: 'n', op: 'count' }]);
  });

  it('sem rollup nenhum, grava null; o novo nasce com nome livre e a contagem', () => {
    expect(fromRollupsForm([], fields)).toBeNull();
    const first = addRollupForm([]);
    expect(first[0]).toMatchObject({ name: 'totals', measures: [{ key: 'records', op: 'count' }] });
    expect(addRollupForm(first)[1].name).toBe('totals-2');
  });

  it('lê o gravado malformado sem quebrar', () => {
    expect(toRollupsForm('x')).toEqual([]);
    expect(toRollupsForm([{ name: 3, measures: [{ op: 'avg' }] }])).toEqual([
      { name: '', label: '', groupBy: [], measures: [{ key: '', op: 'sum', field: '', label: '' }], where: [] },
    ]);
  });
});

describe('a aba grava a lista inteira, e os rollups de complemento voltam no lugar (#104)', () => {
  const patched = { name: 'asm', groupBy: ['a'], measures: [{ key: 'n', op: 'count' as const }], ownerPluginId: 'com.other' };

  it('o escritório que apaga todos os seus não apaga os de outra extensão', () => {
    expect(withPatchedRollups(null, [patched])).toEqual([patched]);
    expect(withPatchedRollups(null, [])).toBeNull();
  });

  it('os do escritório vêm antes, como estavam', () => {
    const own = [{ name: 'mine', groupBy: ['a'], measures: [{ key: 'n', op: 'count' as const }] }];
    expect(withPatchedRollups(own, [patched])?.map((rollup) => rollup.name)).toEqual(['mine', 'asm']);
  });
});

