import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../../domain/entities';
import { entryText, parameterField, referencedValues, writtenEntries } from './approvalDescription';

const field = (key: string, type: FieldDefinition['type'] = 'text', extra: Partial<FieldDefinition> = {}): FieldDefinition =>
  ({ key, label: key, type, required: false, order: 0, origin: 'design', ...extra });
const fields = [field('nome'), field('address.city'), field('cliente', 'reference', { refEntity: 'clientes' })];
const display = (values: object): string => {
  const { value } = values as { value: unknown };
  return value === 'c1' ? 'Ana' : value === 'nome' ? 'Nome' : '—';
};
const text = (one: FieldDefinition | null, value: unknown) => entryText({ key: 'x', field: one, value }, display, '(vazio)');

describe('writtenEntries — nada do que a chamada grava fica de fora', () => {
  it('o objeto cujos campos a tela declara vira uma linha por campo, na ordem da tela; o resto entra pela chave, no fim', () => {
    expect(writtenEntries({ extra: { a: 1 }, address: { zip: '1', city: 'B' }, nome: 'A' }, fields)
      .map(({ key, field: found }) => [key, found?.key ?? null])).toEqual([
      ['nome', 'nome'], ['address.city', 'address.city'], ['extra', null], ['address.zip', null],
    ]);
  });
});

describe('entryText — "não sei mostrar" nunca parece "vazio"', () => {
  it('a referência que não resolveu aparece pelo id, uma a uma', () => {
    expect(text(field('r', 'reference', { refEntity: 'clientes', multi: true }), ['c1', 'c2'])).toBe('Ana, c2');
  });

  it('o número que veio como texto, o objeto e o "true" escrito aparecem como vieram', () => {
    expect(text(field('v', 'currency'), '12,50')).toBe('12,50');
    expect(text(field('t'), { a: 1 })).toBe('{"a":1}');
    expect(text(field('ok', 'checkbox'), 'true')).toBe('true');
  });

  it('esvaziar um campo é dito', () => {
    expect(text(field('nome'), null)).toBe('(vazio)');
    expect(text(null, '')).toBe('(vazio)');
  });
});

describe('parameterField', () => {
  const parameter = { key: 'p', label: 'P' };
  it('o parâmetro que aponta um registro ou uma lista mostra o nome', () => {
    expect(parameterField({ ...parameter, type: 'EntityReference', entityType: 'clientes' })).toMatchObject({ type: 'reference', refEntity: 'clientes' });
    expect(parameterField({ ...parameter, type: 'lookup', lookupCollection: 'ufs' })).toMatchObject({ type: 'select', lookupCollection: 'ufs' });
    expect(parameterField({ ...parameter, type: 'select', options: [{ value: 'a', label: 'A' }] }))
      .toMatchObject({ type: 'select', options: [{ key: 'a', label: 'A' }] });
  });
});

it('referencedValues lê do registro pelo caminho, ou da própria chamada', () => {
  const entries = writtenEntries({ address: { city: 'nova' } }, fields);
  expect(referencedValues(null, entries)).toEqual({ 'address.city': 'nova' });
  expect(referencedValues({ address: { city: 'antiga' } }, entries)).toEqual({ 'address.city': 'antiga' });
});
