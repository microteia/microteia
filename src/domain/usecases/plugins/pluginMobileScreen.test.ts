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

  it('a ação que a tela não põe no registro é recusa, com o lugar e o nome dela', () => {
    const base = pkg({ enabled: true, actions: ['call', 'ghost'] });
    const withAction: MarketplacePlugin = {
      ...base,
      actions: [{ templateId: 'act-call', key: 'call', title: 'Call', icon: 'phone', workflowId: 'wf', danger: false, enabled: true, order: 0 }],
      screens: base.screens?.map((screen) => ({ ...screen, viewActionIds: ['act-call'] })),
    };
    expect(packageMobileScreenIssues(withAction)).toEqual([{
      message: '@core.records/mobile.issue.action-unknown',
      messageParams: { where: 'screens[0].mobile.actions[1]', action: 'ghost' },
    }]);
  });

  it('o desenho que aponta um campo que a tela não tem é recusa, com o caminho inteiro', () => {
    expect(packageIssues(pkg({ enabled: true, detail: { body: [{ type: 'field', field: 'ghost' }] } }))).toContainEqual(expect.objectContaining({
      message: '@core.records/card-template.issue.field-unknown',
      messageParams: { where: 'screens[0].mobile.detail.body[0].field', field: 'ghost' },
    }));
    expect(packageMobileScreenIssues(pkg({ enabled: true, card: { body: [{ type: 'field', field: 'name' }] } }))).toEqual([]);
  });
});
