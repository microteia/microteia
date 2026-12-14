import { describe, expect, it } from 'vitest';
import { conditionRowOf, predicateOf } from './datasetConditionRows';
import { datasetWhereIssues } from '../../../domain/schema/document/documentTemplate';

describe('linhas de condição do dataset no designer', () => {
  it('campo do registro vai e volta como { field }', () => {
    const predicate = { path: 'entry.company', op: 'eq' as const, value: { field: 'company' } };
    const row = conditionRowOf(predicate);
    expect(row).toEqual({ path: 'entry.company', op: 'eq', source: 'field', field: 'company', literal: '' });
    expect(predicateOf(row, 'reference')).toEqual(predicate);
  });

  it('número só vira número quando escrito por inteiro', () => {
    const row = { path: 'amount', op: 'gte' as const, source: 'literal' as const, field: '', literal: '1.' };
    expect(predicateOf(row, 'number').value).toEqual({ literal: '1.' });
    expect(predicateOf({ ...row, literal: '1.5' }, 'currency').value).toEqual({ literal: 1.5 });
  });

  it('texto num campo de texto continua texto, mesmo parecendo número', () => {
    const row = { path: 'code', op: 'eq' as const, source: 'literal' as const, field: '', literal: '10' };
    expect(predicateOf(row, 'text').value).toEqual({ literal: '10' });
  });

  it('booleano vira booleano', () => {
    const row = { path: 'paid', op: 'eq' as const, source: 'literal' as const, field: '', literal: 'true' };
    expect(predicateOf(row, 'checkbox').value).toEqual({ literal: true });
  });

  it('in com valor fixo é sempre lista, separada por vírgula, e volta como o texto', () => {
    const row = { path: 'status', op: 'in' as const, source: 'literal' as const, field: '', literal: 'posted, draft' };
    const predicate = predicateOf(row, 'select');
    expect(predicate.value).toEqual({ literal: ['posted', 'draft'] });
    expect(conditionRowOf(predicate).literal).toBe('posted, draft');
    expect(predicateOf({ ...row, literal: 'posted' }, 'select').value).toEqual({ literal: ['posted'] });
  });

  it('exists não grava valor, e passa na validação da forma', () => {
    const row = { path: 'closedAt', op: 'exists' as const, source: 'literal' as const, field: '', literal: 'x' };
    const predicate = predicateOf(row, 'date');
    expect(predicate).toEqual({ path: 'closedAt', op: 'exists' });
    expect(datasetWhereIssues({ name: 'items', via: 'parent', where: [predicate] }, 'datasets[0]')).toEqual([]);
  });

  it('o que o editor grava passa na validação da forma', () => {
    const where = [
      predicateOf({ path: 'company', op: 'eq', source: 'field', field: 'company', literal: '' }, 'reference'),
      predicateOf({ path: 'status', op: 'in', source: 'literal', field: '', literal: 'a, b' }, 'select'),
      predicateOf({ path: 'amount', op: 'gt', source: 'literal', field: '', literal: '0' }, 'number'),
    ];
    expect(datasetWhereIssues({ name: 'lines', where }, 'datasets[0]')).toEqual([]);
  });
});
