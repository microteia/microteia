import type { RollupCondition, RollupFieldInfo, RollupMeasureOp, RollupSpec } from '../../../../../domain/schema/rollupSpec';
import { ROLLUP_MAX_PER_SCREEN } from '../../../../../domain/schema/rollupSpec';

export interface RollupFormMeasure {
  key: string;
  op: RollupMeasureOp;
  field: string;
  label: string;
}

/** O valor da condição é TEXTO no formulário: vira número ou booleano pelo tipo do campo ao gravar. */
export interface RollupFormCondition {
  field: string;
  equals: string;
}

export interface RollupForm {
  name: string;
  label: string;
  groupBy: string[];
  measures: RollupFormMeasure[];
  where: RollupFormCondition[];
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * A declaração gravada, como a aba a mostra. Mostra o que está gravado, e não o que o motor mantém: um
 * rollup que perdeu um campo tem de aparecer aqui para alguém poder corrigi-lo.
 */
export const toRollupsForm = (stored: unknown): RollupForm[] =>
  Array.isArray(stored)
    ? stored.filter(isPlainObject).map((rollup) => ({
      name: text(rollup.name),
      label: text(rollup.label),
      groupBy: Array.isArray(rollup.groupBy) ? rollup.groupBy.map(text) : [],
      measures: Array.isArray(rollup.measures)
        ? rollup.measures.filter(isPlainObject).map((measure) => ({
          key: text(measure.key),
          op: measure.op === 'count' ? 'count' as const : 'sum' as const,
          field: text(measure.field),
          label: text(measure.label),
        }))
        : [],
      where: Array.isArray(rollup.where)
        ? rollup.where.filter(isPlainObject).map((condition) => ({
          field: text(condition.field),
          equals: condition.equals === undefined || condition.equals === null ? '' : String(condition.equals),
        }))
        : [],
    }))
    : [];

/**
 * O valor digitado no TIPO do campo: a igualdade do banco distingue `"5"` de `5`, e `"true"` não acha o
 * booleano gravado. Número que não lê fica texto — a validação diz o que está errado.
 */
const conditionValue = (condition: RollupFormCondition, fields: readonly RollupFieldInfo[]): RollupCondition['equals'] => {
  const type = fields.find((field) => field.key === condition.field)?.type;
  const raw = condition.equals.trim();
  if (type === 'checkbox') return raw === 'true';
  if (type === 'number' || type === 'currency') {
    const number = Number(raw);
    return raw !== '' && Number.isFinite(number) ? number : raw;
  }
  return raw;
};

/** O que gravar: sem rollup nenhum, `null` apaga a declaração. */
export const fromRollupsForm = (forms: readonly RollupForm[], fields: readonly RollupFieldInfo[]): RollupSpec[] | null => {
  if (forms.length === 0) return null;
  return forms.map((form) => ({
    name: form.name.trim(),
    ...(form.label.trim() !== '' ? { label: form.label.trim() } : {}),
    groupBy: form.groupBy,
    measures: form.measures.map((measure) => ({
      key: measure.key.trim(),
      op: measure.op,
      ...(measure.op === 'sum' ? { field: measure.field } : {}),
      ...(measure.label.trim() !== '' ? { label: measure.label.trim() } : {}),
    })),
    ...(form.where.length > 0
      ? { where: form.where.map((condition) => ({ field: condition.field, equals: conditionValue(condition, fields) })) }
      : {}),
  }));
};

/**
 * O rollup novo já nasce com um nome livre e a contagem — o mínimo que a validação aceita além das chaves
 * do grupo, que só quem declara sabe quais são.
 */
export const addRollupForm = (forms: readonly RollupForm[]): RollupForm[] => {
  if (forms.length >= ROLLUP_MAX_PER_SCREEN) return [...forms];
  const taken = new Set(forms.map((form) => form.name));
  let name = 'totals';
  for (let index = 2; taken.has(name); index += 1) name = `totals-${index}`;
  return [...forms, { name, label: '', groupBy: [], measures: [{ key: 'records', op: 'count', field: '', label: '' }], where: [] }];
};

/**
 * A lista que a aba grava: a do escritório mais os rollups de complemento (#104), que ela não edita mas não
 * pode apagar — a tela é gravada inteira. Sem nenhum dos dois, `null` apaga a declaração.
 */
export const withPatchedRollups = (own: RollupSpec[] | null, patched: readonly RollupSpec[]): RollupSpec[] | null => {
  const all = [...(own ?? []), ...patched];
  return all.length > 0 ? all : null;
};
