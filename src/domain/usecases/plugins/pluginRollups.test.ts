import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { ROLLUPS_SINCE_KERNEL } from '../../schema/rollupSpec';
import type { RollupSpec } from '../../schema/rollupSpec';
import { packageRollupIssues } from './pluginRollups';
import { packageIssues } from './pluginReferences';

const pkg = (rollups: unknown, kernel = `^${ROLLUPS_SINCE_KERNEL}`): MarketplacePlugin => ({
  summary: 'x',
  manifest: { id: 'com.acme.ledger', version: '1.0.0', kernel, name: 'Ledger', contributes: [] },
  workflows: [],
  screens: [{
    key: 'lines',
    titleSingular: 'Line',
    titlePlural: 'Lines',
    icon: 'list',
    titleFieldKey: 'account',
    fields: [
      { key: 'account', label: 'account', type: 'text', required: true, order: 0 },
      { key: 'amount', label: 'amount', type: 'currency', required: true, order: 1 },
    ],
    ...(rollups === undefined ? {} : { rollups: rollups as RollupSpec[] }),
  }],
});

const byAccount = [{ name: 'by-account', groupBy: ['account'], measures: [{ key: 'total', op: 'sum', field: 'amount' }] }];

describe('rollups no pacote', () => {
  it('o rollup certo, com o kernel que o mantém, passa; sem rollup, o kernel não importa', () => {
    expect(packageRollupIssues(pkg(byAccount))).toEqual([]);
    expect(packageRollupIssues(pkg(undefined, '^2.0.0'))).toEqual([]);
    expect(packageRollupIssues(pkg([], '^2.0.0'))).toEqual([]);
  });

  it('o kernel anterior é recusa: ele descartaria a declaração e nada manteria os totais', () => {
    expect(packageIssues(pkg(byAccount, '^2.100.0'))).toContainEqual({
      message: '@core.marketplace/issue.rollup.kernel',
      messageParams: { screen: 'lines', minimum: ROLLUPS_SINCE_KERNEL },
    });
  });

  it('a recusa da forma diz onde está o problema', () => {
    expect(packageRollupIssues(pkg([{ ...byAccount[0], groupBy: ['nope'] }]))).toEqual([{
      message: '@core.records/rollup.issue.field-unknown',
      messageParams: { where: 'screens[0].rollups[0].groupBy[0]', field: 'nope' },
    }]);
  });
});
