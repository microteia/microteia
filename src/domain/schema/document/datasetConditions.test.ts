import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../entities/entitySchemas';
import { createSchemaContext } from '../pathResolver';
import type { SchemaScreen } from '../pathResolver';
import type { DocumentTemplateDataset } from './documentTemplate';
import { datasetRecordPaths, resolveDatasetConditions } from './datasetConditions';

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

/** O livro (registro do documento), os lançamentos e as linhas deles — o cenário da #134. */
const ctx = createSchemaContext([
  screen('registers', [
    field({ key: 'number' }),
    field({ key: 'company', type: 'reference', refEntity: 'companies' }),
    field({ key: 'start', type: 'date' }),
    field({ key: 'end', type: 'date' }),
  ]),
  screen('companies', [field({ key: 'name' })]),
  screen('entries', [
    field({ key: 'number' }),
    field({ key: 'company', type: 'reference', refEntity: 'companies' }),
    field({ key: 'date', type: 'date' }),
    field({ key: 'status' }),
  ]),
  screen('lines', [
    field({ key: 'account' }),
    field({ key: 'entry', type: 'reference', refEntity: 'entries' }),
    field({ key: 'tags', type: 'reference', refEntity: 'companies', multi: true }),
  ]),
]);

const register = {
  number: '12',
  company: { id: 'acme', name: 'ACME' },
  start: new Date('2026-11-01T12:00:00.000Z'),
  end: new Date('2026-11-30T12:00:00.000Z'),
};

const resolve = (dataset: Partial<DocumentTemplateDataset>, record: Record<string, unknown> = register) =>
  resolveDatasetConditions(ctx, { from: 'entries', ...dataset }, 'registers', 'reg1', record);

describe('resolveDatasetConditions (#134)', () => {
  it('a referência do registro vira o id gravado, e a data-só-dia vira o DIA, inteiro', () => {
    expect(resolve({
      where: [
        { path: 'company', op: 'eq', value: { field: 'company' } },
        { path: 'date', op: 'gte', value: { field: 'start' } },
        { path: 'date', op: 'lte', value: { field: 'end' } },
        { path: 'status', op: 'in', value: { literal: ['posted', 'reversed'] } },
      ],
    })).toEqual({
      kind: 'conditions',
      conditions: [
        { path: 'company', op: 'eq', value: 'acme', fromRecord: true },
        { path: 'date', op: 'gte', value: '2026-11-01', fromRecord: true },
        { path: 'date', op: 'lte', value: '2026-11-30', fromRecord: true },
        { path: 'status', op: 'in', value: ['posted', 'reversed'] },
      ],
    });
  });

  it('o via entra à frente, como a igualdade ao id do registro que ele abrevia', () => {
    expect(resolve({ from: 'lines', via: 'entry' }, {})).toEqual({
      kind: 'conditions',
      conditions: [{ path: 'entry', op: 'eq', value: 'reg1', fromRecord: true }],
    });
  });

  it('`exists` não leva valor; `{ field: "id" }` é o id do registro', () => {
    expect(resolve({
      where: [{ path: 'company', op: 'eq', value: { field: 'id' } }, { path: 'status', op: 'exists' }],
    })).toEqual({
      kind: 'conditions',
      conditions: [{ path: 'company', op: 'eq', value: 'reg1', fromRecord: true }, { path: 'status', op: 'exists', value: undefined }],
    });
  });

  it('um campo vazio no registro esvazia a lista — nunca tira a condição', () => {
    expect(resolve({
      where: [{ path: 'company', op: 'eq', value: { field: 'company' } }, { path: 'date', op: 'lte', value: { field: 'end' } }],
    }, { company: 'acme', end: null })).toEqual({ kind: 'empty' });
  });

  it('o caminho que não é da lista, nem de um registro a uma referência simples, é recusado pelo nome', () => {
    expect(resolve({ where: [{ path: 'missing', op: 'eq', value: { literal: 'x' } }] }))
      .toEqual({ kind: 'invalid', path: 'missing' });
    expect(resolve({ from: 'lines', where: [{ path: 'entry.company.name', op: 'eq', value: { literal: 'x' } }] }))
      .toEqual({ kind: 'invalid', path: 'entry.company.name' });
    expect(resolve({ from: 'lines', where: [{ path: 'tags.name', op: 'eq', value: { literal: 'x' } }] }))
      .toEqual({ kind: 'invalid', path: 'tags.name' });
  });

  it('um campo do registro que não existe é recusado — mesmo ao lado de um campo vazio', () => {
    expect(resolve({
      where: [
        { path: 'date', op: 'lte', value: { field: 'end' } },
        { path: 'company', op: 'eq', value: { field: 'owner' } },
      ],
    }, { end: null })).toEqual({ kind: 'invalid', path: 'owner' });
  });

  it('a âncora através de uma referência simples (#134, fase 2): a referência que termina o caminho compara o id gravado no pai', () => {
    expect(resolve({ from: 'lines', where: [{ path: 'entry.company', op: 'eq', value: { field: 'company' } }] }))
      .toEqual({ kind: 'conditions', conditions: [{ path: 'entry.company', op: 'eq', value: 'acme', fromRecord: true }] });
  });

  it('a âncora pelo pai precisa de uma referência simples no primeiro passo', () => {
    // `tags` é referência de vários: não escolhe UM pai.
    expect(resolve({ from: 'lines', where: [{ path: 'tags.name', op: 'eq', value: { field: 'company' } }] }))
      .toEqual({ kind: 'invalid', path: 'tags.name' });
  });

  it('um campo do registro a uma referência simples é aceito', () => {
    expect(resolve({ from: 'lines', where: [{ path: 'entry.status', op: 'eq', value: { literal: 'posted' } }] }))
      .toEqual({ kind: 'conditions', conditions: [{ path: 'entry.status', op: 'eq', value: 'posted' }] });
  });
});

describe('datasetRecordPaths', () => {
  it('os campos do registro que as condições leem, sem repetir e sem o id', () => {
    expect(datasetRecordPaths([
      { name: 'a', from: 'entries', where: [
        { path: 'company', op: 'eq', value: { field: 'company' } },
        { path: 'date', op: 'gte', value: { field: 'start' } },
      ] },
      { name: 'b', from: 'lines', via: 'entry', where: [{ path: 'account', op: 'eq', value: { field: 'company' } }] },
    ])).toEqual(['company', 'start']);
  });
});
