import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL, MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL, MEMBER_VISIBILITY_SINCE_KERNEL, ROOT_SCOPE_SINCE_KERNEL, MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL } from '../../schema/memberVisibility';
import { packageMemberVisibilityIssues } from './pluginMemberVisibility';
import { packageIssues } from './pluginReferences';

const pkg = (memberVisibility: unknown, kernel = `^${MEMBER_VISIBILITY_SINCE_KERNEL}`): MarketplacePlugin => ({
  summary: 'x',
  manifest: { id: 'com.acme.desk', version: '1.0.0', kernel, name: 'Desk', contributes: [] },
  workflows: [],
  screens: [{
    key: 'replies',
    titleSingular: 'Reply',
    titlePlural: 'Replies',
    icon: 'message',
    titleFieldKey: 'text',
    fields: [
      { key: 'text', label: 'text', type: 'textarea', required: true, order: 0 },
      { key: 'issuer', label: 'issuer', type: 'reference', refEntity: 'members', required: false, order: 1 },
      { key: 'team', label: 'team', type: 'reference', refEntity: 'members', multi: true, required: false, order: 2 },
    ],
    ...(memberVisibility === undefined ? {} : { memberVisibility: memberVisibility as { userFields: string[] } }),
  }],
});

describe('memberVisibility no pacote', () => {
  it('a declaração certa, com o kernel que a entende, passa; sem ela, o kernel não importa', () => {
    expect(packageMemberVisibilityIssues(pkg({ userFields: ['issuer', 'team'], bypassPermission: 'replies.supervise' })))
      .toEqual([]);
    expect(packageMemberVisibilityIssues(pkg(undefined, '^2.0.0'))).toEqual([]);
    expect(packageMemberVisibilityIssues(pkg(null, '^2.0.0'))).toEqual([]);
  });

  it('o kernel anterior é recusa: ele ignoraria a restrição e todo membro leria todos os registros', () => {
    expect(packageIssues(pkg({ userFields: ['issuer'] }, '^2.74.0'))).toContainEqual({
      message: '@core.marketplace/issue.member-visibility.kernel',
      messageParams: { screen: 'replies', minimum: MEMBER_VISIBILITY_SINCE_KERNEL },
    });
  });

  it('recusa o campo que não é referência a membro — o nome de alguém num texto nunca casaria com um uid', () => {
    expect(packageMemberVisibilityIssues(pkg({ userFields: ['text'] }))).toEqual([{
      message: '@core.marketplace/issue.member-visibility.field-not-member',
      messageParams: { screen: 'replies', subject: 'text', max: '4' },
    }]);
  });

  it('recusa o campo que a tela não tem, a lista vazia e a forma errada', () => {
    expect(packageMemberVisibilityIssues(pkg({ userFields: ['owner'] }))[0]).toMatchObject({
      message: '@core.marketplace/issue.member-visibility.field-unknown',
      messageParams: { subject: 'owner' },
    });
    expect(packageMemberVisibilityIssues(pkg({ userFields: [] }))[0].message)
      .toBe('@core.marketplace/issue.member-visibility.fields-empty');
    expect(packageMemberVisibilityIssues(pkg('issuer'))[0].message)
      .toBe('@core.marketplace/issue.member-visibility.shape');
  });
});

// ─── A herança (#66) ─────────────────────────────────────────────────────────────────────────────

const inheriting = (rootVisibility: unknown, kernel = `^${MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL}`): MarketplacePlugin => ({
  summary: 'x',
  manifest: { id: 'com.acme.books', version: '1.0.0', kernel, name: 'Books', contributes: [] },
  workflows: [],
  screens: [
    {
      key: 'clients',
      titleSingular: 'Client',
      titlePlural: 'Clients',
      icon: 'user',
      titleFieldKey: 'name',
      fields: [
        { key: 'name', label: 'name', type: 'text', required: true, order: 0 },
        { key: 'handler', label: 'handler', type: 'reference', refEntity: 'members', required: false, order: 1 },
      ],
      ...(rootVisibility === undefined ? {} : { memberVisibility: rootVisibility as { userFields: string[] } }),
    },
    {
      key: 'invoices',
      titleSingular: 'Invoice',
      titlePlural: 'Invoices',
      icon: 'file',
      titleFieldKey: 'number',
      fields: [
        { key: 'number', label: 'number', type: 'text', required: true, order: 0 },
        { key: 'client', label: 'client', type: 'reference', refEntity: 'clients', required: true, order: 1 },
      ],
      memberVisibility: { inheritFrom: { field: 'client' } },
    },
  ],
});

describe('memberVisibility.inheritFrom no pacote', () => {
  it('herdar de uma raiz do pacote que nomeia os próprios membros passa', () => {
    expect(packageMemberVisibilityIssues(inheriting({ userFields: ['handler'] }))).toEqual([]);
  });

  it('a raiz do pacote sem restrição é recusa', () => {
    expect(packageMemberVisibilityIssues(inheriting(undefined))).toContainEqual({
      message: '@core.marketplace/issue.member-visibility.inherit-target',
      messageParams: { screen: 'invoices', subject: 'clients', max: '' },
    });
  });

  it('o kernel anterior à herança é recusa: ele fecharia a tela para todos', () => {
    expect(packageMemberVisibilityIssues(inheriting({ userFields: ['handler'] }, `^${MEMBER_VISIBILITY_SINCE_KERNEL}`))).toEqual([{
      message: '@core.marketplace/issue.member-visibility.inherit-kernel',
      messageParams: { screen: 'invoices', minimum: MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL },
    }]);
  });
});

describe('memberVisibility.inheritFrom em cadeia no pacote (#71)', () => {
  const chained = (kernel: string, batchVisibility: unknown = { inheritFrom: { field: 'company' } }): MarketplacePlugin => ({
    summary: 'x',
    manifest: { id: 'com.acme.books', version: '1.0.0', kernel, name: 'Books', contributes: [] },
    workflows: [],
    screens: [
      { key: 'companies', titleSingular: 'C', titlePlural: 'Cs', icon: 'user', titleFieldKey: 'name',
        fields: [{ key: 'name', label: 'n', type: 'text', required: true, order: 0 }, { key: 'handler', label: 'h', type: 'reference', refEntity: 'members', required: false, order: 1 }],
        memberVisibility: { userFields: ['handler'] } },
      { key: 'batches', titleSingular: 'B', titlePlural: 'Bs', icon: 'file', titleFieldKey: 'code',
        fields: [{ key: 'code', label: 'c', type: 'text', required: true, order: 0 }, { key: 'company', label: 'co', type: 'reference', refEntity: 'companies', required: true, order: 1 }],
        memberVisibility: batchVisibility as { inheritFrom: { field: string } } },
      { key: 'entries', titleSingular: 'E', titlePlural: 'Es', icon: 'file', titleFieldKey: 'memo', parentEntity: 'batches', parentFieldKey: 'batch',
        fields: [{ key: 'memo', label: 'm', type: 'text', required: true, order: 0 }, { key: 'batch', label: 'b', type: 'reference', refEntity: 'batches', required: true, order: 1 }],
        memberVisibility: { inheritFrom: 'parent' } },
    ],
  });

  it('a cadeia até uma raiz que nomeia, com o kernel da cadeia, passa', () => {
    expect(packageMemberVisibilityIssues(chained(`^${MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL}`))).toEqual([]);
  });

  it('o kernel anterior à cadeia é recusa', () => {
    expect(packageMemberVisibilityIssues(chained(`^${MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL}`))).toEqual([{
      message: '@core.marketplace/issue.member-visibility.chain-kernel',
      messageParams: { screen: 'entries', minimum: MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL },
    }]);
  });

  it('a cadeia que volta sobre si mesma é recusa', () => {
    const issues = packageMemberVisibilityIssues(chained(`^${MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL}`, { inheritFrom: { field: 'company' } }))
      .concat(packageMemberVisibilityIssues({
        ...chained(`^${MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL}`),
        screens: chained(`^${MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL}`).screens?.map((screen) => (screen.key === 'companies'
          ? { ...screen, fields: [...screen.fields, { key: 'entry', label: 'e', type: 'reference' as const, refEntity: 'entries', required: false, order: 2 }], memberVisibility: { inheritFrom: { field: 'entry' } } }
          : screen)),
      }));
    expect(issues).toContainEqual(expect.objectContaining({ message: '@core.marketplace/issue.member-visibility.inherit-chain' }));
  });
});

describe('escopo por raiz no pacote (#72)', () => {
  it('a chave por raiz num kernel anterior é recusa', () => {
    const base = inheriting({ userFields: ['handler'] });
    const pkgWithKey: MarketplacePlugin = {
      ...base,
      screens: base.screens?.map((screen) => (screen.key === 'invoices' ? { ...screen, keys: [{ name: 'n', kind: 'unique' as const, fields: ['number'], scope: 'root' as const }] } : screen)),
    };
    expect(packageMemberVisibilityIssues(pkgWithKey)).toContainEqual({
      message: '@core.marketplace/issue.member-visibility.root-scope-kernel',
      messageParams: { screen: 'invoices', minimum: ROOT_SCOPE_SINCE_KERNEL },
    });
    expect(packageMemberVisibilityIssues({ ...pkgWithKey, manifest: { ...pkgWithKey.manifest, kernel: `^${ROOT_SCOPE_SINCE_KERNEL}` } })).toEqual([]);
  });
});

describe('o container de trabalho no pacote (#74)', () => {
  const withContainer = (kernel: string, both = false): MarketplacePlugin => {
    const base = inheriting({ userFields: ['handler'], container: true }, kernel);
    return both
      ? { ...base, screens: [...(base.screens ?? []), { ...(base.screens ?? [])[0], key: 'branches', memberVisibility: { userFields: ['handler'], container: true } }] }
      : base;
  };

  it('um container com o kernel que o entende passa', () => {
    expect(packageMemberVisibilityIssues(withContainer(`^${MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL}`))).toEqual([]);
  });

  it('dois containers, ou o kernel anterior, são recusa', () => {
    const k = `^${MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL}`;
    expect(packageMemberVisibilityIssues(withContainer(k, true)).map((issue) => issue.message))
      .toContain('@core.marketplace/issue.member-visibility.container-duplicate');
    expect(packageMemberVisibilityIssues(withContainer(`^${MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL}`)).map((issue) => issue.message))
      .toContain('@core.marketplace/issue.member-visibility.container-kernel');
  });
});
