import type { DocumentDatasetLiteral, DocumentDatasetPredicate } from '../../../domain/schema/document/documentTemplate';
import type { QueryOperator } from '../../../domain/schema/querySpec';
import { QUERY_OPERATORS_WITHOUT_VALUE } from '../../../domain/schema/querySpec';

/** De onde a condição tira o valor comparado, como o editor o mostra. */
export type DatasetConditionSource = 'field' | 'literal';

/**
 * Uma condição como o editor a edita: o valor fixo fica no TEXTO digitado, e só vira número, booleano
 * ou lista ao ser gravado — converter a cada tecla comeria o ponto de "1." antes do "5".
 */
export interface DatasetConditionRow {
  path: string;
  op: QueryOperator;
  source: DatasetConditionSource;
  field: string;
  literal: string;
}

const NUMERIC_TYPES = new Set(['number', 'currency']);

/**
 * O texto digitado no tipo do campo comparado. Só o número escrito por inteiro vira número: uma
 * igualdade entre `10` e `'10'` não casa no Firestore, mas "1." no meio da digitação também não é dez.
 */
const literalScalar = (text: string, fieldType: string | undefined): string | number | boolean => {
  const trimmed = text.trim();
  if (fieldType && NUMERIC_TYPES.has(fieldType) && trimmed !== '' && String(Number(trimmed)) === trimmed) return Number(trimmed);
  if (fieldType === 'checkbox' && (trimmed === 'true' || trimmed === 'false')) return trimmed === 'true';
  return fieldType && NUMERIC_TYPES.has(fieldType) ? trimmed : text;
};

const literalText = (literal: DocumentDatasetLiteral | undefined): string =>
  Array.isArray(literal) ? literal.map(String).join(', ') : literal === undefined ? '' : String(literal);

export const conditionRowOf = (predicate: DocumentDatasetPredicate): DatasetConditionRow => {
  const value = predicate.value;
  const fromField = !!value && 'field' in value;
  return {
    path: String(predicate.path ?? ''),
    op: predicate.op,
    source: fromField || !value ? 'field' : 'literal',
    field: fromField ? String(value.field ?? '') : '',
    literal: value && 'literal' in value ? literalText(value.literal) : '',
  };
};

/**
 * A condição gravada. `in` com valor fixo é sempre uma lista, separada por vírgula, porque é a forma
 * que a validação exige; com campo do registro, o campo é que traz a lista.
 */
export const predicateOf = (row: DatasetConditionRow, fieldType: string | undefined): DocumentDatasetPredicate => {
  if (QUERY_OPERATORS_WITHOUT_VALUE.includes(row.op)) return { path: row.path, op: row.op };
  if (row.source === 'field') return { path: row.path, op: row.op, value: { field: row.field } };
  const literal: DocumentDatasetLiteral = row.op === 'in'
    ? row.literal.split(',').map((piece) => literalScalar(piece.trim(), fieldType))
    : literalScalar(row.literal, fieldType);
  return { path: row.path, op: row.op, value: { literal } };
};
