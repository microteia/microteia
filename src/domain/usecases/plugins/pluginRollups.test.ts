import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import {
  PATCHED_ROLLUPS_SINCE_KERNEL,
  ROLLUP_LEGACY_MAX_PER_SCREEN,
  ROLLUP_WIDER_LIMIT_SINCE_KERNEL,
  ROLLUPS_SINCE_KERNEL,
} from '../../schema/rollupSpec';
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

describe('rollups num complemento de tela (#104)', () => {
  const patching = (rollups: unknown, kernel = `^${PATCHED_ROLLUPS_SINCE_KERNEL}`): MarketplacePlugin => ({
    summary: 'x',
    manifest: { id: 'com.fiscal.assessment', version: '1.0.0', kernel, name: 'Assessment', contributes: [] },
    workflows: [],
    screenPatches: [{
      target: 'src-invoice-items',
      targetKind: 'sourceId',
      fields: [{ key: 'asm_segregation', label: 'Segregation', type: 'select', required: false, order: 0 }],
      rollups: rollups as RollupSpec[],
    }],
  });
  const segregation = [{
    name: 'asm-segregation',
    groupBy: ['company', 'month', 'asm_segregation'],
    where: [{ field: 'status', equals: 'authorized' }],
    measures: [{ key: 'revenue', op: 'sum', field: 'revenue' }],
  }];

  it('agrupa por campos da tela alvo, que daqui não se vê, e passa', () => {
    expect(packageRollupIssues(patching(segregation))).toEqual([]);
  });

  it('o campo do próprio complemento continua conferido', () => {
    const wrong = [{ ...segregation[0], measures: [{ key: 'n', op: 'sum', field: 'asm_segregation' }] }];
    expect(packageRollupIssues(patching(wrong)).map((one) => one.message)).toEqual(['@core.records/rollup.issue.measure-field-type']);
  });

  it('o kernel que não aplica rollup de complemento é recusa', () => {
    expect(packageRollupIssues(patching(segregation, `^${ROLLUPS_SINCE_KERNEL}`))).toEqual([{
      message: '@core.marketplace/issue.rollup.patch-kernel',
      messageParams: { screen: 'src-invoice-items', minimum: PATCHED_ROLLUPS_SINCE_KERNEL },
    }]);
  });

  it('a posse escrita à mão é recusa — na tela e no complemento', () => {
    const stamped = [{ ...segregation[0], ownerPluginId: 'com.someone' }];
    expect(packageRollupIssues(patching(stamped))).toEqual([{
      message: '@core.marketplace/issue.rollup.owner',
      messageParams: { where: 'screenPatches[0].rollups[0]' },
    }]);
    expect(packageRollupIssues(pkg([{ ...byAccount[0], ownerPluginId: 'com.someone' }]))).toEqual([{
      message: '@core.marketplace/issue.rollup.owner',
      messageParams: { where: 'screens[0].rollups[0]' },
    }]);
  });
});

describe('o teto maior por tela (#104)', () => {
  const wide = Array.from({ length: ROLLUP_LEGACY_MAX_PER_SCREEN + 1 }, (_, i) => ({ ...byAccount[0], name: `r${i}` }));

  it('mais rollups que o teto antigo exigem o kernel que os mantém todos', () => {
    expect(packageRollupIssues(pkg(wide, `^${ROLLUPS_SINCE_KERNEL}`))).toEqual([{
      message: '@core.marketplace/issue.rollup.limit-kernel',
      messageParams: {
        screen: 'lines',
        count: String(ROLLUP_LEGACY_MAX_PER_SCREEN + 1),
        legacy: String(ROLLUP_LEGACY_MAX_PER_SCREEN),
        minimum: ROLLUP_WIDER_LIMIT_SINCE_KERNEL,
      },
    }]);
    expect(packageRollupIssues(pkg(wide, `^${ROLLUP_WIDER_LIMIT_SINCE_KERNEL}`))).toEqual([]);
  });

  it('até o teto antigo, o kernel dos rollups basta', () => {
    expect(packageRollupIssues(pkg(wide.slice(0, ROLLUP_LEGACY_MAX_PER_SCREEN)))).toEqual([]);
  });
});

