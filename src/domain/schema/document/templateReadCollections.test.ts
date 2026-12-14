import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../entities/entitySchemas';
import { createSchemaContext } from '../pathResolver';
import { resolveQueryTable } from '../querySpec';
import type { SchemaScreen } from '../pathResolver';
import type { DocumentTemplateDataset } from './documentTemplate';
import { collectTemplatePaths, parseTemplate } from './templateGrammar';
import { hopCollections, recordTemplateReadCollections } from './templateReadCollections';

const field = (overrides: Partial<FieldDefinition> & Pick<FieldDefinition, 'key'>): FieldDefinition => ({
  label: overrides.key,
  origin: 'design',
  type: 'text',
  required: false,
  order: 0,
  ...overrides,
});

const screen = (id: string, fields: FieldDefinition[]): SchemaScreen => ({
  id,
  collection: id,
  titleSingular: id,
  titleFieldKey: fields[0]?.key ?? 'title',
  fields,
});

const ctx = createSchemaContext([
  screen('registers', [
    field({ key: 'number' }),
    field({ key: 'company', type: 'reference', refEntity: 'companies' }),
    field({ key: 'start', type: 'date' }),
    field({ key: 'owners', type: 'reference', refEntity: 'people', multi: true }),
  ]),
  screen('companies', [field({ key: 'name' }), field({ key: 'city', type: 'reference', refEntity: 'cities' })]),
  screen('cities', [field({ key: 'name' })]),
  screen('people', [field({ key: 'name' })]),
  screen('categories', [field({ key: 'kind' })]),
  screen('accounts', [field({ key: 'code' })]),
  screen('entries', [
    field({ key: 'number' }),
    field({ key: 'register', type: 'reference', refEntity: 'registers' }),
    field({ key: 'company', type: 'reference', refEntity: 'companies' }),
    field({ key: 'date', type: 'date' }),
    field({ key: 'category', type: 'reference', refEntity: 'categories' }),
    field({ key: 'account', type: 'reference', refEntity: 'accounts' }),
  ]),
]);

const pathsOf = (body: string) => collectTemplatePaths(parseTemplate(body).nodes);
const read = (body: string, datasets?: DocumentTemplateDataset[]) =>
  recordTemplateReadCollections(ctx, 'registers', datasets, pathsOf(body)).sort();

describe('recordTemplateReadCollections (#146)', () => {
  it('só campos do registro: nada além dele', () => {
    expect(read('{{number}} {{start}}')).toEqual([]);
  });

  it('a referência no texto lê a tela apontada, e cada hop seguinte a dele', () => {
    expect(read('{{company.name}}')).toEqual(['companies']);
    expect(read('{{company.city.name}}')).toEqual(['cities', 'companies']);
  });

  it('o laço sobre uma referência de vários do registro lê a tela dos itens', () => {
    expect(read('{{#each owners}}{{name}}{{/each}}')).toEqual(['people']);
  });

  it('a lista lê a tela dela, e o `via` — que compara o id do registro — não cobra o registro de novo', () => {
    const lines: DocumentTemplateDataset = { name: 'lines', from: 'entries', via: 'register' };
    expect(read('{{#each lines}}{{number}}{{/each}}', [lines])).toEqual(['entries']);
  });

  it('o que o laço da lista atravessa é lido', () => {
    const lines: DocumentTemplateDataset = { name: 'lines', from: 'entries', via: 'register' };
    expect(read('{{#each lines}}{{account.code}}{{/each}}', [lines])).toEqual(['accounts', 'entries']);
  });

  it('a condição e a ordem que PASSAM por uma referência leem a tela dela; as que param nela comparam o id', () => {
    const lines: DocumentTemplateDataset = {
      name: 'lines',
      from: 'entries',
      where: [
        { path: 'company', op: 'eq', value: { field: 'company' } },
        { path: 'category.kind', op: 'eq', value: { literal: 'revenue' } },
      ],
      orderBy: [{ path: 'account.code', dir: 'asc' }],
    };
    // `company` do registro é lido para responder a condição — o `{ field }` hidrata a referência.
    expect(read('{{#each lines}}{{number}}{{/each}}', [lines])).toEqual(['accounts', 'categories', 'companies', 'entries']);
  });

  it('a lista sem laço no texto continua lida — e cobrada', () => {
    const lines: DocumentTemplateDataset = { name: 'lines', from: 'entries', via: 'register' };
    expect(read('{{number}}', [lines])).toEqual(['entries']);
  });

  it('a lista de registros da mesma tela traz a tela do registro de volta', () => {
    const siblings: DocumentTemplateDataset = { name: 'siblings', from: 'registers', via: 'company' };
    expect(read('{{#each siblings}}{{number}}{{/each}}', [siblings])).toEqual(['registers']);
  });

  it('a tela da lista que não existe não entra — a geração a recusa antes de ler', () => {
    const ghost: DocumentTemplateDataset = { name: 'ghost', from: 'nowhere', via: 'register' };
    expect(read('{{#each ghost}}{{x}}{{/each}}', [ghost])).toEqual([]);
  });
});

describe('hopCollections', () => {
  const root = resolveQueryTable('entries', ctx)!.root;

  it('colhe o hop mesmo de um caminho que não resolve inteiro', () => {
    expect(hopCollections(ctx, root, ['company.missing'])).toEqual(['companies']);
  });

  it('comparando id, o caminho que termina na referência não lê o apontado', () => {
    expect(hopCollections(ctx, root, ['company'], true)).toEqual([]);
    expect(hopCollections(ctx, root, ['company'])).toEqual(['companies']);
  });
});
