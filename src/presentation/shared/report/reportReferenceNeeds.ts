import type { FieldDefinition } from '../../../domain/entities/entitySchemas';
import { MEMBER_REFERENCE_ENTITY } from '../../../domain/schema/memberVisibility';
import type { SchemaContext } from '../../../domain/schema/pathResolver';
import { reportDimensionValue } from '../../../domain/schema/report/reportComputedDimension';
import type { ReportGroupKey, ReportResult } from '../../../domain/schema/report/reportResult';
import { isComputedDimension, REPORT_OTHERS_KEY } from '../../../domain/schema/report/reportSpec';
import type { ReportSpec } from '../../../domain/schema/report/reportSpec';
import { fieldAtPath } from './reportFilterFields';

/**
 * Os registros APONTADOS que o relatório mostra, no formato que `useEnsureReferencedRecords` lê: um campo
 * por dimensão de referência — com a chave da DIMENSÃO, porque duas dimensões podem chegar a campos de mesmo
 * nome em telas diferentes — e um registro só, que leva em cada um a lista de ids daquela dimensão.
 */
export interface ReportReferenceNeeds {
  fields: FieldDefinition[];
  record: Record<string, string[]>;
}

const add = (into: Map<string, Set<string>>, dimension: string, id: unknown): void => {
  if (typeof id !== 'string' || id === '' || id === REPORT_OTHERS_KEY) return;
  into.get(dimension)?.add(id);
};

/**
 * O servidor manda o id do apontado como chave do grupo, e é a tela que o nomeia — pelos registros que a
 * sessão CONHECE. Ninguém pedia os que o relatório aponta: sem a tela deles aberta antes, o grupo e a coluna
 * mostravam "—" (#136).
 *
 * A chave que já vem rotulada (o nó da árvore, o balde, a faixa) não é id de nada; o registro hidratado já
 * traz o título dele. Só o id cru entra.
 */
export const reportReferenceNeeds = (
  spec: ReportSpec,
  ctx: SchemaContext,
  table: string,
  result: ReportResult | null,
  records: readonly Record<string, unknown>[] = [],
): ReportReferenceNeeds => {
  const fields: FieldDefinition[] = [];
  const dimensions = (spec.dataset.dimensions ?? []).filter((dimension) => {
    if (isComputedDimension(dimension)) return false;
    const field = fieldAtPath(ctx, table, dimension.path);
    if (field?.type !== 'reference' || !field.refEntity || field.refEntity === MEMBER_REFERENCE_ENTITY) return false;
    fields.push({ ...field, key: dimension.key });
    return true;
  });
  const ids = new Map(dimensions.map((dimension) => [dimension.key, new Set<string>()]));
  if (ids.size === 0) return { fields: [], record: {} };

  const keyOf = (entry: ReportGroupKey): void => {
    if (entry.label === undefined) add(ids, entry.dimension, entry.key);
  };
  for (const row of result?.rows ?? []) row.keys.forEach(keyOf);
  for (const column of result?.columns ?? []) column.forEach(keyOf);

  const rows = [...(result?.records ?? []), ...(result?.rows ?? []).flatMap((row) => row.records ?? []), ...records];
  for (const row of rows) {
    for (const dimension of dimensions) {
      const value = reportDimensionValue(row, dimension);
      for (const item of Array.isArray(value) ? value : [value]) add(ids, dimension.key, item);
    }
  }

  return {
    fields: fields.filter((field) => (ids.get(field.key)?.size ?? 0) > 0),
    record: Object.fromEntries([...ids].filter(([, set]) => set.size > 0).map(([key, set]) => [key, [...set].sort()])),
  };
};
