import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../../../../domain/entities';
import { mobileCreateFields } from './mobileCreateFields';

const field = (key: string, order: number, over: Partial<FieldDefinition> = {}): FieldDefinition =>
  ({ key, label: key, type: 'text', required: false, order, origin: 'design', section: 'Geral', ...over }) as FieldDefinition;

const FIELDS = [field('a', 0), field('b', 1), field('c', 2), field('pai', 3, { hiddenInForm: true })];
const shown = (result: FieldDefinition[]) => [...result]
  .filter((one) => !one.hiddenInForm)
  .sort((x, y) => x.order - y.order)
  .map((one) => one.key);

describe('mobileCreateFields', () => {
  it('sem lista, o formulário inteiro, como no computador', () => {
    expect(mobileCreateFields(FIELDS, { fields: null }, {})).toEqual(FIELDS);
  });

  it('com lista, só ela aparece, na ordem dela e sem seções; o resto fica no formulário', () => {
    const result = mobileCreateFields(FIELDS, { fields: ['c', 'a'] }, {});
    expect(shown(result)).toEqual(['c', 'a']);
    expect(result.map((one) => one.key)).toEqual(['a', 'b', 'c', 'pai']);
    expect(result.find((one) => one.key === 'c')?.section).toBeNull();
  });

  it('o campo de fora que falhou aparece depois da lista, e o escondido pela declaração não', () => {
    const result = mobileCreateFields(FIELDS, { fields: ['c'] }, { b: 'obrigatório', pai: 'obrigatório' });
    expect(shown(result)).toEqual(['c', 'b']);
  });
});
