import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../entities/entitySchemas';
import { createSchemaContext } from '../screenEntity';
import type { SchemaScreen } from '../screenEntity';
import type { RollupSpec } from '../rollupSpec';
import {
  parseRollupReportTable,
  rollupDatasetOf,
  rollupReportIssues,
  rollupReportPermissions,
  rollupReportTable,
  rollupReportView,
  rollupSchemaScreen,
} from './reportRollup';
import { reportAccessPermissions, reportSchemaOf, reportSourceMissing } from './reportSnapshot';
import { reportDrillEnabled } from './reportSpec';
import type { ReportSpec } from './reportSpec';
import { validateReportSpec } from './validateReportSpec';

const field = (key: string, type: FieldDefinition['type'], extra: Partial<FieldDefinition> = {}): FieldDefinition => ({
  key, label: `@acme/${key}`, type, required: false, order: 0, origin: 'design', ...extra,
});

const byAccount: RollupSpec = {
  name: 'by-account-month',
  label: '@acme/trial-balance',
  groupBy: ['account', 'period'],
  measures: [
    { key: 'debit', op: 'sum', field: 'debit' },
    { key: 'lines', op: 'count' },
  ],
};

const lines: SchemaScreen = {
  id: 'lines',
  titleSingular: 'Line',
  titlePlural: 'Lines',
  titleFieldKey: 'account',
  fields: [
    field('account', 'select', { lookupCollection: 'accounts' }),
    field('period', 'text', { logic: { compute: 'substring(date, 0, 7)' } }),
    field('debit', 'currency'),
    field('owner', 'reference', { refEntity: 'members' }),
  ],
  rollups: [byAccount],
};

const ctx = createSchemaContext([lines]);
const restricted = createSchemaContext([{ ...lines, memberVisibility: { userFields: ['owner'] } }]);

const spec: ReportSpec = {
  v: 1,
  dataset: {
    kind: 'rollup',
    table: 'lines',
    rollup: 'by-account-month',
    dimensions: [{ key: 'account', path: 'account' }],
    measures: [{ key: 'debit', op: 'sum', path: 'debit' }, { key: 'lines', op: 'sum', path: 'lines' }],
  },
  shape: { kind: 'summary', groupBy: [{ dimension: 'account' }], values: ['debit', 'lines'] },
};

describe('a tabela sintética do rollup', () => {
  it('vai e volta pelo nome da coleção e do rollup', () => {
    const table = rollupReportTable('lines', 'by-account-month');
    expect(parseRollupReportTable(table)).toEqual({ collection: 'lines', rollup: 'by-account-month' });
    expect(parseRollupReportTable('lines')).toBeNull();
    expect(parseRollupReportTable('rollup:lines#')).toBeNull();
    expect(rollupDatasetOf(table)).toEqual({ kind: 'rollup', table: 'lines', rollup: 'by-account-month' });
  });

  it('a chave do grupo herda a definição do campo; a medida é número, e a soma de moeda é moeda', () => {
    const screen = rollupSchemaScreen('lines', byAccount, ctx);
    expect(screen.fields.map((one) => [one.key, one.type])).toEqual([
      ['account', 'select'], ['period', 'text'], ['debit', 'currency'], ['lines', 'number'],
    ]);
    expect(screen.fields[0].lookupCollection).toBe('accounts');
    expect(screen.fields[1].logic).toBeNull();
    expect(screen.fields[3].label).toBe('@core.reports/rollup.field.records');
    expect(screen.titlePlural).toBe('@acme/trial-balance');
  });

  it('a vista é um relatório de coleção sobre a tabela sintética, e valida contra o esquema do rollup', () => {
    const view = rollupReportView(spec);
    expect(view.dataset).toMatchObject({ kind: undefined, table: 'rollup:lines#by-account-month' });
    expect(view.dataset.rollup).toBeUndefined();
    const { ctx: schema, table } = reportSchemaOf(spec, ctx, []);
    expect(table).toBe('rollup:lines#by-account-month');
    expect(validateReportSpec(view, { schema }).filter((issue) => (issue.severity ?? 'error') === 'error')).toEqual([]);
  });

  it('não há detalhamento: a linha é um grupo, nos dois lados da vista', () => {
    expect(reportDrillEnabled(spec)).toBe(false);
    expect(reportDrillEnabled(rollupReportView(spec))).toBe(false);
  });
});

describe('o que o relatório sobre um rollup não pode pedir', () => {
  const errors = (candidate: ReportSpec): string[] => rollupReportIssues(candidate).map((issue) => issue.error);

  it('contar linhas contaria grupos; a média delas seria média de somas', () => {
    const counting: ReportSpec = { ...spec, dataset: { ...spec.dataset, measures: [{ key: 'n', op: 'count' }, { key: 'm', op: 'avg', path: 'debit' }] } };
    expect(errors(counting)).toEqual(['@core.reports/rollup.measure-count', '@core.reports/rollup.measure-avg']);
    expect(errors(rollupReportView(counting))).toEqual(['@core.reports/rollup.measure-count', '@core.reports/rollup.measure-avg']);
    const distinct: ReportSpec = { ...spec, dataset: { ...spec.dataset, measures: [{ key: 'n', op: 'count', path: 'account', distinct: true }] } };
    expect(errors(distinct)).toEqual([]);
  });

  it('atravessar uma referência leria o que o grupo não guarda', () => {
    const hop: ReportSpec = { ...spec, dataset: { ...spec.dataset, dimensions: [{ key: 'city', path: 'owner.city' }] } };
    expect(errors(hop)).toContain('@core.reports/rollup.path-hop');
  });

  it('sem o nome do rollup, e com relacionados, recusa; o relatório de coleção não é afetado', () => {
    expect(errors({ ...spec, dataset: { ...spec.dataset, rollup: '' } })).toContain('@core.reports/rollup.name-missing');
    expect(errors({ ...spec, dataset: { ...spec.dataset, related: [{ table: 'x', via: 'y', mode: 'with' }] } })).toContain('@core.reports/rollup.related');
    expect(errors({ ...spec, dataset: { table: 'lines', measures: [{ key: 'n', op: 'count' }] } })).toEqual([]);
  });
});

describe('quem lê o rollup', () => {
  it('a leitura da coleção basta quando ninguém restringe quem lê cada registro', () => {
    expect(rollupReportPermissions(spec, ctx)).toEqual(['lines.read']);
    expect(reportAccessPermissions(spec, ctx, undefined)).toEqual(['lines.read']);
  });

  it('onde a tela restringe por registro, exige a supervisão — o grupo somou todos', () => {
    expect(rollupReportPermissions(spec, restricted)).toEqual(['lines.read', 'lines.read-all']);
  });

  it('numa tela que herda, o rollup é separado por raiz e a leitura da coleção basta (#103)', () => {
    const companies: SchemaScreen = {
      id: 'companies', titleSingular: 'Company', titlePlural: 'Companies', titleFieldKey: 'owner',
      fields: [field('owner', 'reference', { refEntity: 'members' })],
      memberVisibility: { userFields: ['owner'], container: true },
    };
    const inherits = { userFields: [], inheritFrom: { field: 'company' }, rootField: 'company', rootCollection: 'companies' };
    const perRoot = createSchemaContext([companies, { ...lines, memberVisibility: inherits, rollups: [{ ...byAccount, byRoot: true }] }]);
    expect(rollupReportPermissions(spec, perRoot)).toEqual(['lines.read']);

    // Sem a separação (um retrato de antes da #103), ou com a herança sem raiz resolvida, segue a supervisão.
    const unsplit = createSchemaContext([companies, { ...lines, memberVisibility: inherits }]);
    expect(rollupReportPermissions(spec, unsplit)).toEqual(['lines.read', 'companies.read-all']);
    const unresolved = createSchemaContext([companies, {
      ...lines, memberVisibility: { userFields: [], inheritFrom: 'parent' }, rollups: [{ ...byAccount, byRoot: true }],
    }]);
    expect(rollupReportPermissions(spec, unresolved)).toHaveLength(2);
  });

  it('a permissão própria do relatório soma-se às da coleção', () => {
    const own: ReportSpec = { ...spec, access: { permission: 'acme.finance' } };
    expect(rollupReportPermissions(own, ctx)).toEqual(['acme.finance', 'lines.read']);
  });

  it('o rollup que saiu da tela fecha a porta, e a recusa diz qual', () => {
    const gone: ReportSpec = { ...spec, dataset: { ...spec.dataset, rollup: 'gone' } };
    expect(reportAccessPermissions(gone, ctx, undefined)).toBeNull();
    expect(reportSourceMissing(gone)).toEqual({
      error: '@core.reports/rollup.missing', errorParams: { collection: 'lines', rollup: 'gone' },
    });
  });
});
