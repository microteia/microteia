// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/document/datasetConditions.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/document/datasetConditions.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { QueryOperator } from '../querySpec';
import { resolveQueryTable } from '../querySpec';
import type { SchemaContext } from '../pathResolver';
import { getValueAtPath, parsePath, resolvePath } from '../pathResolver';
import type { DocumentDatasetPredicate, DocumentTemplateDataset } from './documentTemplate';
import { datasetPredicates, isDatasetAnchor, isDatasetParentAnchor } from './documentTemplate';

/** Uma condição do dataset com o valor já tirado do registro do documento. */
export interface ResolvedDatasetCondition {
  path: string;
  op: QueryOperator;
  value: unknown;
  /**
   * O valor veio do REGISTRO (`{ field }`, inclusive o `via`), e não de um literal. É a condição ligada ao
   * registro que escolhe por onde a lista é lida (#134, fase 2): `kind = 'debit'` é igualdade sobre campo
   * próprio, mas escolhe os débitos de todos — a empresa do registro, através do pai, escolhe os dela.
   */
  fromRecord?: boolean;
}

export type DatasetConditionsOutcome =
  | { kind: 'conditions'; conditions: ResolvedDatasetCondition[] }
  /** Um `{ field }` vazio no registro: a lista é vazia, nunca "sem esse filtro". */
  | { kind: 'empty' }
  /** O caminho que não resolve — da lista ou do registro —, pelo texto declarado. */
  | { kind: 'invalid'; path: string };

const DAY_PREFIX = /^\d{4}-\d{2}-\d{2}/;

const isTimestampLike = (value: unknown): value is { toDate: () => Date } =>
  !!value && typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function';

/**
 * O dia de uma data-só-dia, no texto que a comparação em memória lê como o DIA INTEIRO
 * (`compareWithDay`): `lte fim` inclui o último dia, como nos filtros de relatório. A data-só-dia é
 * gravada ancorada no meio do dia UTC (`parseDateOnly`), e por isso o dia é o da data em UTC.
 */
const dayText = (value: unknown): unknown => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (isTimestampLike(value)) return dayText(value.toDate());
  if (typeof value === 'string' && DAY_PREFIX.test(value.trim())) return value.trim().slice(0, 10);
  return value;
};

/** Uma referência lida do registro pode vir hidratada; a consulta compara o id gravado. */
const idOrValue = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !isTimestampLike(value)
  && typeof (value as { id?: unknown }).id === 'string'
    ? (value as { id: string }).id
    : value;

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** Os caminhos do registro do documento que as condições leem — a geração os pede junto dos do texto. */
export const datasetRecordPaths = (datasets: readonly DocumentTemplateDataset[] | undefined): string[] => [
  ...new Set((datasets ?? []).flatMap((dataset) => datasetPredicates(dataset)
    .flatMap((predicate) => {
      const value = predicate.value as { field?: unknown } | undefined;
      return typeof value?.field === 'string' && value.field.trim() !== '' && value.field.trim() !== 'id'
        ? [value.field.trim()]
        : [];
    }))),
];

/**
 * As condições do dataset (#134) prontas para a consulta: cada caminho conferido contra a tela dos
 * filhos — um campo dela, ou um campo do registro a UMA referência simples —, e cada `{ field }` lido do
 * registro do documento. O `via` entra como a igualdade ao id que ele abrevia.
 *
 * A data comparada com uma data-só-dia vira o dia, e a referência, o id. Um `{ field }` vazio esvazia a
 * lista inteira: tirar a condição devolveria os registros de TODOS os períodos, e isso pareceria o certo.
 */
export const resolveDatasetConditions = (
  ctx: SchemaContext,
  dataset: Pick<DocumentTemplateDataset, 'from' | 'via' | 'where'>,
  collection: string,
  recordId: string,
  record: Record<string, unknown>,
): DatasetConditionsOutcome => {
  const childRoot = resolveQueryTable(dataset.from, ctx)?.root;
  const recordRoot = resolveQueryTable(collection, ctx)?.root;
  const conditions: ResolvedDatasetCondition[] = [];
  let empty = false;
  for (const predicate of datasetPredicates(dataset) as DocumentDatasetPredicate[]) {
    const path = predicate.path.trim();
    const target = childRoot ? resolvePath(ctx, childRoot, parsePath(path)) : null;
    // O resolvedor aceita chave desconhecida (`unknown`) — a expressão tolera campo que ainda vai existir.
    // Aqui não: a condição sobre um campo que não há seria falsa em todo registro, e a lista sairia vazia.
    // Uma referência SIMPLES de distância, no máximo; a que TERMINA o caminho (`entry.company`) compara o
    // id gravado no pai, e não conta como um segundo passo.
    const crossed = target?.hops.filter((hop) => hop.atPath !== path) ?? [];
    if (!target?.valid || target.node.kind === 'unknown' || crossed.length > 1 || target.hops.some((hop) => hop.multi)) {
      return { kind: 'invalid', path };
    }
    const value = predicate.value;
    if (value === undefined) {
      conditions.push({ path, op: predicate.op, value: undefined });
      continue;
    }
    if ('literal' in value) {
      conditions.push({ path, op: predicate.op, value: value.literal });
      continue;
    }
    const field = value.field.trim();
    let read: unknown;
    if (field === 'id') {
      read = recordId;
    } else {
      const source = recordRoot ? resolvePath(ctx, recordRoot, parsePath(field)) : null;
      if (!source?.valid || source.node.kind === 'unknown') return { kind: 'invalid', path: field };
      read = getValueAtPath(record, parsePath(field));
    }
    const isDay = target.node.kind === 'scalar' && target.node.type === 'date';
    const normalized = Array.isArray(read)
      ? read.map((item) => (isDay ? dayText(item) : idOrValue(item)))
      : isDay ? dayText(read) : idOrValue(read);
    if (isEmpty(normalized)) empty = true;
    conditions.push({ path, op: predicate.op, value: normalized, fromRecord: true });
  }
  // A lista ancorada só pelo pai (#134, fase 2) precisa de uma igualdade que passe por uma referência
  // simples: `nome.campo` sobre um objeto, ou sobre a referência de vários, não escolhe pai nenhum.
  const predicates = datasetPredicates(dataset) as DocumentDatasetPredicate[];
  if (!predicates.some(isDatasetAnchor)) {
    const anchors = predicates.filter(isDatasetParentAnchor);
    const throughReference = anchors.some((anchor) => {
      const first = anchor.path.trim().split('.')[0];
      const hop = childRoot ? resolvePath(ctx, childRoot, parsePath(anchor.path.trim())).hops[0] : undefined;
      return hop !== undefined && hop.atPath === first && !hop.multi;
    });
    if (anchors.length > 0 && !throughReference) return { kind: 'invalid', path: anchors[0].path.trim() };
  }
  // Conferidos TODOS os caminhos antes: um vazio não pode esconder uma condição sobre campo que não existe.
  return empty ? { kind: 'empty' } : { kind: 'conditions', conditions };
};
