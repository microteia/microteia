import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { packageMobileScreenIssues } from './pluginMobileScreen';
import { packageIssues } from './pluginReferences';

const pkg = (mobile: unknown): MarketplacePlugin => ({
  summary: 'x',
  manifest: { id: 'com.acme.crm', version: '1.0.0', kernel: '^2.0.0', name: 'CRM', contributes: [] },
  workflows: [],
  screens: [{
    key: 'leads',
    titleSingular: 'Lead',
    titlePlural: 'Leads',
    icon: 'user',
    titleFieldKey: 'name',
    fields: [{ key: 'name', label: 'name', type: 'text', required: true, order: 0 }],
    ...(mobile === undefined ? {} : { mobile: mobile as { enabled: boolean } }),
  }],
});

describe('mobile no pacote', () => {
  it('a declaração certa e a ausência passam, em qualquer kernel: um anterior só a ignora', () => {
    expect(packageMobileScreenIssues(pkg({ enabled: true, order: 1 }))).toEqual([]);
    expect(packageMobileScreenIssues(pkg(undefined))).toEqual([]);
  });

  it('a malformada é recusa do pacote, e diz onde está', () => {
    expect(packageIssues(pkg({ enabled: 'sim' }))).toContainEqual(expect.objectContaining({
      message: '@core.records/mobile.issue.enabled',
      messageParams: { where: 'screens[0].mobile.enabled' },
    }));
  });
});
