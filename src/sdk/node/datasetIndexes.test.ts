import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin, TemplateField } from '../../domain/entities/MarketplacePlugin';
import type { DocumentDatasetPredicate, DocumentTemplateDataset } from '../../domain/schema/document/documentTemplate';
import { documentTemplateContribution } from '../../domain/schema/document/documentTemplate';
import type { FirestoreIndexSpec } from '../../domain/schema/plugin/backendRequirement';
import { datasetIndexReport } from './datasetIndexes';

const field = (key: string, type: TemplateField['type'] = 'text', extra: Partial<TemplateField> = {}): TemplateField =>
  ({ key, label: key, type, required: false, order: 0, ...extra });

const screen = (key: string, fields: TemplateField[]) =>
  ({ key, titleSingular: key, titlePlural: key, icon: 'list', titleFieldKey: fields[0].key, fields });

const pkg = (datasets: Partial<DocumentTemplateDataset>[], indexes?: FirestoreIndexSpec[]): MarketplacePlugin => ({
  summary: 'x',
  manifest: {
    id: 'com.acme.ledger',
    version: '1.0.0',
    kernel: '^2.177.0',
    name: 'Ledger',
    contributes: [documentTemplateContribution({
      key: 'register',
      title: 'Register',
      collection: 'register',
      format: 'markdown',
      body: '{{#each lines}}{{title}}{{/each}}',
      datasets: datasets.map((dataset) => ({ name: 'lines', from: 'line', ...dataset })),
    })],
    ...(indexes ? { backend: { indexes } } : {}),
  },
  workflows: [],
  screens: [
    screen('company', [field('name')]),
    screen('entry', [
      field('title'),
      field('company', 'reference', { refEntity: 'company' }),
      field('date', 'date'),
      field('status'),
      field('tags', 'text', { multi: true }),
      field('due', 'date', { logic: { derive: 'date + 30' } }),
    ]),
    screen('line', [field('title'), field('entry', 'reference', { refEntity: 'entry' }), field('kind'), field('posted', 'date')]),
    screen('register', [field('title'), field('company', 'reference', { refEntity: 'company' }), field('start', 'date'), field('end', 'date')]),
  ],
});

const asc = (fieldPath: string) => ({ fieldPath, order: 'ASCENDING' as const });
const index = (collectionGroup: string, ...fields: string[]): FirestoreIndexSpec =>
  ({ collectionGroup, queryScope: 'COLLECTION', fields: fields.map(asc) });

const PERIOD = (prefix = ''): DocumentDatasetPredicate[] => [
  { path: `${prefix}company`, op: 'eq', value: { field: 'company' } },
  { path: `${prefix}date`, op: 'gte', value: { field: 'start' } },
  { path: `${prefix}date`, op: 'lte', value: { field: 'end' } },
];

describe('datasetIndexReport — a faixa que fica em memória por falta de índice (#147)', () => {
  it('âncora própria com faixa e sem índice: avisa nomeando o índice da leitura', () => {
    const [finding, ...others] = datasetIndexReport(pkg([{ from: 'entry', where: PERIOD() }]));
    expect(others).toEqual([]);
    expect(finding).toMatchObject({ template: 'register', list: 'lines' });
    expect(finding.detail).toContain('backend.indexes');
    expect(finding.detail).toContain("collectionGroup: 'entry'");
    expect(finding.detail).toContain("fields: [{ fieldPath: 'company', order: 'ASCENDING' }, { fieldPath: 'date', order: 'ASCENDING' }]");
  });

  it('com o índice declarado, nada a dizer', () => {
    expect(datasetIndexReport(pkg([{ from: 'entry', where: PERIOD() }], [index('entry', 'company', 'date')]))).toEqual([]);
  });

  it('o índice declarado com outro conjunto de igualdades não basta', () => {
    const where: DocumentDatasetPredicate[] = [...PERIOD(), { path: 'status', op: 'in', value: { literal: ['posted'] } }];
    const [finding] = datasetIndexReport(pkg([{ from: 'entry', where }], [index('entry', 'company', 'date')]));
    expect(finding.detail).toContain("{ fieldPath: 'company', order: 'ASCENDING' }, { fieldPath: 'status', order: 'ASCENDING' }, { fieldPath: 'date', order: 'ASCENDING' }");
    expect(datasetIndexReport(pkg([{ from: 'entry', where }], [index('entry', 'status', 'company', 'date')]))).toEqual([]);
  });

  it('âncora no pai: o índice é o da leitura dos PAIS', () => {
    const [finding] = datasetIndexReport(pkg([{ where: PERIOD('entry.') }]));
    expect(finding.detail).toContain("collectionGroup: 'entry'");
    expect(finding.detail).toContain("{ fieldPath: 'company', order: 'ASCENDING' }, { fieldPath: 'date', order: 'ASCENDING' }");
    expect(datasetIndexReport(pkg([{ where: PERIOD('entry.') }], [index('entry', 'company', 'date')]))).toEqual([]);
  });

  it('âncora própria do registro (via): a faixa da lista é a da própria lista', () => {
    const where: DocumentDatasetPredicate[] = [
      { path: 'posted', op: 'gte', value: { field: 'start' } },
      { path: 'entry.date', op: 'lte', value: { field: 'end' } },
    ];
    const [finding] = datasetIndexReport(pkg([{ via: 'entry', where }]));
    expect(finding.detail).toContain("collectionGroup: 'line'");
    expect(finding.detail).toContain("{ fieldPath: 'entry', order: 'ASCENDING' }, { fieldPath: 'posted', order: 'ASCENDING' }");
  });

  it('sem faixa, ou com a faixa num campo que não é gravado, não há índice a sugerir', () => {
    expect(datasetIndexReport(pkg([{ from: 'entry', where: [PERIOD()[0], { path: 'status', op: 'eq', value: { literal: 'posted' } }] }]))).toEqual([]);
    expect(datasetIndexReport(pkg([{ from: 'entry', where: [PERIOD()[0], { path: 'due', op: 'gte', value: { field: 'start' } }] }]))).toEqual([]);
    expect(datasetIndexReport(pkg([{ via: 'company' }]))).toEqual([]);
  });

  it('a igualdade num campo de vários fica fora do índice, como fica fora da consulta', () => {
    const where: DocumentDatasetPredicate[] = [...PERIOD(), { path: 'tags', op: 'eq', value: { literal: 'x' } }];
    const [finding] = datasetIndexReport(pkg([{ from: 'entry', where }]));
    expect(finding.detail).not.toContain("'tags'");
  });

  it('não sugere índice para a tela que não vem no pacote', () => {
    expect(datasetIndexReport(pkg([{ from: 'outra', fromSourceId: 'com.other:outra', where: PERIOD() }]))).toEqual([]);
  });
});
