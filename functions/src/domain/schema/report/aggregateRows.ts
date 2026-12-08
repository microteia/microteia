// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/aggregateRows.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/aggregateRows.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { applyAggregationOp } from '../aggregationSpec';
import { getValueAtPath, parsePath } from '../pathResolver';
import { matchesResolvedPredicates } from '../predicateMatch';
import { deterministicRecordOrder } from '../recordOrder';
import type { ResolvedPredicate } from '../predicateMatch';
import { bucketDateValue, reportBucketOf } from './reportBuckets';
import { reportDimensionValue } from './reportComputedDimension';
import { computedMeasureReferences, evaluateComputedMeasure, isComputedMeasure } from './reportComputedMeasure';
import type { ReportGroupKey, ReportResult, ReportRow, ReportTotals } from './reportResult';
import { isAggregateMeasure, REPORT_OTHERS_KEY, reportGranularityOf } from './reportSpec';
import type { ReportDimension, ReportGroupLevel, ReportMeasure, ReportSpec } from './reportSpec';
import { REPORT_TREE_DIRECT_LABEL, isTreeDimension, reportSubtree } from './reportTree';
import type { ReportTree } from './reportTree';

export interface ReportAggregateLimits {
  /** Teto de LINHAS devolvidas — grupos, não registros varridos. */
  maxGroups: number;
  /** Teto de colunas do pivô. Uma dimensão de coluna com 5000 valores derrubaria a tela. */
  maxColumns: number;
  /** Teto de registros do relatório tabular. */
  maxRecords: number;
}

export const DEFAULT_REPORT_AGGREGATE_LIMITS: ReportAggregateLimits = {
  maxGroups: 500,
  maxColumns: 50,
  maxRecords: 500,
};

export interface AggregateReportInput {
  spec: ReportSpec;
  /** As linhas já varridas, hidratadas e materializadas. */
  rows: Record<string, unknown>[];
  /**
   * Os filtros de MEDIDA já resolvidos, por chave de medida.
   *
   * A resolução do `InputMapping` fica com quem tem contexto (a callable, o preview); a comparação
   * fica aqui, pura. É o que permite ao preview da autoria e ao executor devolverem o mesmo número
   * sem duas implementações do agregador.
   */
  measureFilters?: Record<string, ResolvedPredicate[]>;
  scanned?: number;
  complete?: boolean;
  limits?: Partial<ReportAggregateLimits>;
  now?: Date;
  /** As árvores lidas pelo servidor, por chave de dimensão (#127). Sem a da dimensão, ela agrupa pela folha. */
  trees?: Record<string, ReportTree>;
}

/** O separador das chaves compostas: fora do alcance de qualquer valor digitado. */
const KEY_SEPARATOR = '\u001f';

/** A chave canônica de uma célula do pivô. Exportada porque o renderizador precisa casar com ela. */
export const reportCellKey = (keys: ReportGroupKey[]): string =>
  keys.map((entry) => entry.key).join(KEY_SEPARATOR);

/** O que um valor ausente vira. Vazio é grupo legítimo — "sem responsável" é uma resposta. */
const EMPTY_KEY = '';

const scalarKey = (value: unknown): string => {
  if (value === null || value === undefined) return EMPTY_KEY;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => scalarKey(item)).join(',');
  // O que identifica um REGISTRO apontado é o id dele — e a linha chega HIDRATADA, com o registro
  // inteiro onde o documento guarda o id. Sem isto, toda referência caía na mesma chave,
  // `[object Object]`: um grupo só para apontados diferentes, e uma contagem distinta respondendo 1.
  if (typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id;
  }
  return String(value);
};

/**
 * O REGISTRO como ele atravessa a rede.
 *
 * A resposta da callable é serializada pelo codificador do Firebase, e ele transforma um `Date` em
 * `{}` — `Object.entries` de uma data não tem uma entrada sequer. A coluna de data de uma lista
 * simples chegava à tela como `[object Object]`: a data inteira perdida, e nada na tela dizendo que
 * se perdeu. Aqui ela vira texto ISO, que é o formato que o produto inteiro fala e o único que
 * sobrevive ao `.json`.
 *
 * É na AGREGAÇÃO e não na Cloud Function porque `records` é o que o contrato entrega — a mesma
 * função responde ao executor e à pré-visualização da autoria, e as duas atravessam a mesma rede.
 */
const wireValue = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(wireValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, wireValue(item)]),
    );
  }
  return value;
};

/**
 * O registro como sai no resultado, no formato do fio — COM o lugar reservado das dimensões calculadas.
 * Sem ele, a coluna de uma calculada não tinha de onde sair (`reportDimensionValue`).
 */
const recordOut = (row: Record<string, unknown>): Record<string, unknown> =>
  wireValue(row) as Record<string, unknown>;

/**
 * A chave do grupo desta dimensão, nesta linha.
 *
 * Granularidade que não se aplica ao valor (não é data, ou é desconhecida deste kernel) cai no VALOR
 * CRU — nunca num balde diferente. Um mês exibido como dia é uma tabela grande; um mês exibido como
 * trimestre é uma mentira, e o leitor não tem como notar.
 */
const dimensionKeyOf = (row: Record<string, unknown>, dimension: ReportDimension): ReportGroupKey => {
  const raw = reportDimensionValue(row, dimension);

  // Com faixas, o grupo é a FAIXA — e o que não cai em nenhuma é o grupo vazio, nunca o valor cru: um
  // aging com um grupo por número de dias seria a tabela que as faixas existem para evitar.
  if ((dimension.buckets ?? []).length > 0) {
    const bucket = reportBucketOf(dimension.buckets ?? [], raw);
    return bucket
      ? { dimension: dimension.key, key: bucket.key, label: bucket.label ?? bucket.key }
      : { dimension: dimension.key, key: scalarKey(null) };
  }

  const granularity = reportGranularityOf(dimension.granularity);

  if (granularity) {
    const bucket = bucketDateValue(raw, granularity, dimension.timeZone);
    if (bucket !== null) return { dimension: dimension.key, key: bucket, label: bucket };
  }

  return { dimension: dimension.key, key: scalarKey(raw) };
};

const measureValue = (
  measure: ReportMeasure,
  rows: Record<string, unknown>[],
  filters: ResolvedPredicate[],
): number | null => {
  // Um `kind` que este kernel não conhece é recusado antes, pelo nome da capacidade que falta.
  // Devolver `null` é a segunda linha de defesa, nunca a primeira.
  if (!isAggregateMeasure(measure)) return null;

  const selected = filters.length > 0
    ? rows.filter((row) => matchesResolvedPredicates(row, filters))
    : rows;

  if (measure.op === 'count') {
    if (!measure.distinct || !measure.path) return selected.length;
    const distinct = new Set<string>();
    for (const row of selected) {
      const value = getValueAtPath(row, parsePath(measure.path));
      if (value !== null && value !== undefined) distinct.add(scalarKey(value));
    }
    return distinct.size;
  }

  if (!measure.path) return null;
  const segments = parsePath(measure.path);
  return applyAggregationOp(measure.op, selected.map((row) => getValueAtPath(row, segments)));
};

interface GroupNode {
  keys: ReportGroupKey[];
  rows: Record<string, unknown>[];
  children: Map<string, GroupNode>;
}

const emptyNode = (keys: ReportGroupKey[]): GroupNode => ({ keys, rows: [], children: new Map() });

/**
 * Constrói a árvore de grupos, um nível por `ReportGroupLevel`, na ordem declarada.
 *
 * `prefix` são as chaves de quem já está acima: é o que deixa o grupo residual ("Outros") ganhar a
 * sua própria subárvore, com as chaves certas, a partir só das linhas que juntou.
 */
const buildTree = (
  rows: Record<string, unknown>[],
  levels: ReportGroupLevel[],
  dimensions: Map<string, ReportDimension>,
  prefix: ReportGroupKey[] = [],
): GroupNode => {
  const root = emptyNode(prefix);

  for (const row of rows) {
    let node = root;
    node.rows.push(row);

    for (const level of levels) {
      const dimension = dimensions.get(level.dimension);
      if (!dimension) break;

      const key = dimensionKeyOf(row, dimension);
      const existing = node.children.get(key.key);
      const child = existing ?? emptyNode([...node.keys, key]);
      if (!existing) node.children.set(key.key, child);
      child.rows.push(row);
      node = child;
    }
  }

  return root;
};

/** O que ordenar e cortar um nível precisa saber além dele mesmo. */
interface LevelContext {
  dimensions: Map<string, ReportDimension>;
  measures: ReportMeasure[];
  filters: Record<string, ResolvedPredicate[]>;
  /** Os níveis da árvore inteira — o grupo residual precisa dos que vêm abaixo dele. */
  levels: ReportGroupLevel[];
}

const lastKey = (node: GroupNode): string => node.keys[node.keys.length - 1]?.key ?? '';

/**
 * Os membros de UM nível, ordenados e cortados pelo `limit` da dimensão.
 *
 * Devolve também se algo ficou de FORA, e não é detalhe: o total geral é somado sobre todas as linhas
 * varridas, então um nível cortado mostra linhas que não fecham com o próprio total. Sem este sinal o
 * relatório dizia isso em silêncio — com ele, o corte entra no MESMO aviso de resultado parcial que a
 * varredura já usa, e quem lê sabe que está vendo os primeiros.
 *
 * Com `others`, o que ficou de fora vira UM grupo residual e nada se perde: as linhas visíveis fecham
 * com o total, e o resultado não é parcial.
 *
 * A ordem por MEDIDA é o Top N. O grupo sem valor naquela medida vai para o fim nos dois sentidos —
 * "maiores primeiro" que abrisse com quem não tem número seria uma lista de vazios.
 */
const sortedChildren = (
  node: GroupNode,
  depth: number,
  ctx: LevelContext,
): { shown: GroupNode[]; dropped: boolean } => {
  const children = [...node.children.values()];
  const level = ctx.levels[depth];
  const dimension = level ? ctx.dimensions.get(level.dimension) : undefined;
  const direction = dimension?.sort?.dir === 'desc' ? -1 : 1;
  const by = dimension?.sort?.by;
  const byMeasure = by !== undefined && ctx.measures.some((measure) => measure.key === by)
    ? by
    : undefined;

  if (byMeasure) {
    const score = new Map(children.map((child) => [
      child,
      valuesOf(ctx.measures, [byMeasure], child.rows, ctx.filters)[byMeasure] ?? null,
    ] as const));
    children.sort((left, right) => {
      const a = score.get(left) ?? null;
      const b = score.get(right) ?? null;
      if (a === null && b === null) return lastKey(left).localeCompare(lastKey(right));
      if (a === null) return 1;
      if (b === null) return -1;
      return (a - b) * direction || lastKey(left).localeCompare(lastKey(right));
    });
  } else if ((dimension?.buckets ?? []).length > 0) {
    // As faixas na ordem DECLARADA: "0–30, 31–60, 90+" ordenado pela chave seria "31–60, 90+, 0–30".
    const order = new Map((dimension?.buckets ?? []).map((bucket, index) => [bucket.key, index] as const));
    const rank = (child: GroupNode): number => order.get(lastKey(child)) ?? Number.MAX_SAFE_INTEGER;
    children.sort((left, right) => (rank(left) - rank(right)) * direction);
  } else {
    children.sort((left, right) => lastKey(left).localeCompare(lastKey(right)) * direction);
  }

  const limit = dimension?.limit;
  if (!dimension || !Number.isFinite(limit) || (limit ?? 0) <= 0 || children.length <= (limit as number)) {
    return { shown: children, dropped: false };
  }

  const shown = children.slice(0, limit);
  if (dimension.others !== true) return { shown, dropped: true };

  const rest = children.slice(limit);
  const residualKeys = [...node.keys, { dimension: dimension.key, key: REPORT_OTHERS_KEY }];
  const residualRows = rest.flatMap((child) => child.rows);
  const residual = buildTree(residualRows, ctx.levels.slice(depth + 1), ctx.dimensions, residualKeys);
  residual.rows = residualRows;
  return { shown: [...shown, residual], dropped: false };
};

/**
 * A linha pertence ao membro? O residual não tem valor próprio: pertence a ele quem NÃO é nenhum dos
 * membros mostrados daquele nível — é a única forma de a célula "Outros" de um pivô somar alguma coisa.
 */
const belongsTo = (
  row: Record<string, unknown>,
  entry: ReportGroupKey,
  dimensions: Map<string, ReportDimension>,
  shownKeys: Map<string, Set<string>>,
): boolean => {
  const dimension = dimensions.get(entry.dimension);
  if (!dimension) return false;
  const key = dimensionKeyOf(row, dimension).key;
  if (entry.key === REPORT_OTHERS_KEY) return !(shownKeys.get(entry.dimension)?.has(key) ?? false);
  return key === entry.key;
};

/**
 * Os valores das medidas pedidas, sobre as linhas de UM grupo.
 *
 * A medida calculada lê as medidas que cita no MESMO grupo — inclusive as que a dobra não exibe: uma
 * taxa de êxito precisa do total de casos sem que a coluna dele apareça. Por isso o valor de cada
 * medida é resolvido sob demanda e lembrado, e só as pedidas saem no resultado.
 */
const valuesOf = (
  measures: ReportMeasure[],
  keys: string[],
  rows: Record<string, unknown>[],
  filters: Record<string, ResolvedPredicate[]>,
): Record<string, number | null> => {
  const byKey = new Map(measures.map((measure) => [measure.key, measure] as const));
  const resolved = new Map<string, number | null>();
  const resolving = new Set<string>();

  const valueOf = (key: string): number | null => {
    if (resolved.has(key)) return resolved.get(key) ?? null;
    const measure = byKey.get(key);
    if (!measure || resolving.has(key)) return null;

    resolving.add(key);
    const value = isComputedMeasure(measure)
      ? evaluateComputedMeasure(measure, Object.fromEntries(
        computedMeasureReferences(measure).map((reference) => [reference, valueOf(reference)]),
      ))
      : measureValue(measure, rows, filters[key] ?? []);
    resolving.delete(key);
    resolved.set(key, value);
    return value;
  };

  const values: Record<string, number | null> = {};
  for (const key of keys) {
    if (byKey.has(key)) values[key] = valueOf(key);
  }
  return values;
};

const totalsOf = (
  measures: ReportMeasure[],
  keys: string[],
  rows: Record<string, unknown>[],
  filters: Record<string, ResolvedPredicate[]>,
): ReportTotals => ({
  values: valuesOf(measures, keys, rows, filters),
  count: rows.length,
});

interface TreeWalkInput {
  /** O grupo dos níveis de cima: os filhos dele são as FOLHAS da árvore — a chave que cada linha guarda. */
  parent: GroupNode;
  depth: number;
  dimension: ReportDimension;
  tree: ReportTree;
  ctx: LevelContext;
  values: string[];
  showEmpty: boolean;
  room: () => number;
  emit: (row: ReportRow) => void;
}

/**
 * O nível que se abre em ÁRVORE (#127): cada nó com o título dele e a soma de tudo abaixo, em ordem de árvore,
 * o recuo dizendo a profundidade.
 *
 * Cada linha está numa folha só, e cada nó soma as linhas da SUBÁRVORE dele — nunca a soma das somas dos
 * filhos. É o que mantém o total certo com uma medida que não é soma, e o total geral, somado sobre as linhas,
 * nunca conta duas vezes.
 *
 * A linha que aponta para um nó que tem filhos aparece numa linha "direto" logo abaixo dele: sem ela, os filhos
 * não fechariam com o pai. A que aponta para um nó que a árvore não tem (apagado) ou para nenhum sobe como raiz,
 * com a chave dela — some-la seria tirar da conta o que o total geral conta.
 */
const walkTree = (input: TreeWalkInput): { truncated: boolean } => {
  const { parent, depth, dimension, tree, ctx } = input;
  const leafRows = new Map<string, Record<string, unknown>[]>();
  for (const child of parent.children.values()) {
    const key = child.keys[child.keys.length - 1]?.key;
    if (key !== undefined) leafRows.set(key, child.rows);
  }

  const rowsUnder = new Map<string, Record<string, unknown>[]>();
  const under = (id: string): Record<string, unknown>[] => {
    const cached = rowsUnder.get(id);
    if (cached) return cached;
    const found = [...reportSubtree(tree, id)].flatMap((member) => leafRows.get(member) ?? []);
    rowsUnder.set(id, found);
    return found;
  };

  const direction = dimension.sort?.dir === 'desc' ? -1 : 1;
  const by = dimension.sort?.by;
  const byMeasure = by !== undefined && ctx.measures.some((measure) => measure.key === by) ? by : undefined;
  const titleOf = (id: string): string => tree.nodes.get(id)?.title ?? id;
  const ordered = (ids: readonly string[]): string[] => {
    const shown = ids.filter((id) => input.showEmpty || under(id).length > 0);
    if (!byMeasure) {
      return shown.sort((left, right) => titleOf(left).localeCompare(titleOf(right)) * direction || left.localeCompare(right));
    }
    const score = new Map(shown.map((id) => [id, valuesOf(ctx.measures, [byMeasure], under(id), ctx.filters)[byMeasure] ?? null] as const));
    return shown.sort((left, right) => {
      const a = score.get(left) ?? null;
      const b = score.get(right) ?? null;
      if (a === null && b === null) return titleOf(left).localeCompare(titleOf(right));
      if (a === null) return 1;
      if (b === null) return -1;
      return (a - b) * direction || titleOf(left).localeCompare(titleOf(right));
    });
  };

  let truncated = false;
  const emit = (row: ReportRow): boolean => {
    if (input.room() <= 0) {
      truncated = true;
      return false;
    }
    input.emit(row);
    return true;
  };
  const keyOf = (id: string, direct = false): ReportGroupKey => ({
    dimension: dimension.key,
    key: id,
    label: direct ? REPORT_TREE_DIRECT_LABEL : titleOf(id),
    ...(direct ? { direct: true } : {}),
  });

  const visit = (id: string, nodeDepth: number): boolean => {
    const children = ordered(tree.children.get(id) ?? []);
    const own = leafRows.get(id) ?? [];
    const level = depth + nodeDepth;
    const inner = children.length > 0;
    if (!emit({
      keys: [...parent.keys, keyOf(id)],
      values: valuesOf(ctx.measures, input.values, under(id), ctx.filters),
      count: under(id).length,
      level,
      ...(inner ? { subtotal: true } : {}),
    })) return false;
    if (inner && own.length > 0 && !emit({
      keys: [...parent.keys, keyOf(id, true)],
      values: valuesOf(ctx.measures, input.values, own, ctx.filters),
      count: own.length,
      level: level + 1,
    })) return false;
    for (const child of children) {
      if (!visit(child, nodeDepth + 1)) return false;
    }
    return true;
  };

  // Raízes: as da árvore, e as chaves que a árvore não conhece — o nó apagado, ou o registro sem nó.
  const strays = [...parent.children.values()]
    .filter((child) => !tree.nodes.has(child.keys[child.keys.length - 1]?.key ?? ''))
    .sort((left, right) => (left.keys[left.keys.length - 1]?.key ?? '').localeCompare(right.keys[right.keys.length - 1]?.key ?? ''));
  for (const root of ordered(tree.children.get(null) ?? [])) {
    if (!visit(root, 0)) return { truncated: true };
  }
  for (const stray of strays) {
    if (!emit({
      keys: stray.keys,
      values: valuesOf(ctx.measures, input.values, stray.rows, ctx.filters),
      count: stray.rows.length,
      level: depth,
    })) return { truncated: true };
  }
  return { truncated };
};

/**
 * Agrega as linhas varridas no resultado que a tela, o CSV e a impressão consomem.
 *
 * É FUNÇÃO PURA, e fora da Cloud Function de propósito: é o que faz o preview da autoria devolver
 * exatamente o número que o executor devolve, e o que deixa um executor paginado de amanhã reusá-la
 * sem mudar o nome nem a forma da callable.
 */
export const aggregateReportRows = (input: AggregateReportInput): ReportResult => {
  const { spec, rows } = input;
  const limits = { ...DEFAULT_REPORT_AGGREGATE_LIMITS, ...input.limits };
  const filters = input.measureFilters ?? {};
  const measures = spec.dataset.measures ?? [];
  const dimensions = new Map((spec.dataset.dimensions ?? []).map((one) => [one.key, one]));
  const contextOf = (levels: ReportGroupLevel[]): LevelContext => ({ dimensions, measures, filters, levels });

  const base = {
    shape: spec.shape.kind,
    scanned: input.scanned ?? rows.length,
    complete: input.complete ?? true,
    generatedAt: (input.now ?? new Date()).toISOString(),
  };

  if (spec.shape.kind === 'tabular') {
    const measureKeys = measures.map((measure) => measure.key);
    const levels = spec.shape.groupBy ?? [];
    const totals = measureKeys.length > 0 ? totalsOf(measures, measureKeys, rows, filters) : null;

    if (levels.length === 0) {
      return {
        ...base,
        columns: [],
        rows: [],
        records: rows.slice(0, limits.maxRecords).map((row) => recordOut(row)),
        totals,
        completeGroups: rows.length <= limits.maxRecords,
      };
    }

    /*
     * A LISTA AGRUPADA devolve as duas coisas: a árvore de grupos e, na folha de cada um, os
     * registros dele.
     *
     * O teto de registros é do RELATÓRIO, não do grupo: gastá-lo por grupo deixaria um relatório de
     * duzentos grupos devolver cem mil linhas. Quem esgota o teto marca o resultado como parcial, no
     * mesmo aviso que a varredura já usa — o grupo seguinte aparece sem detalhe, e isso precisa ser
     * dito em vez de parecer um grupo vazio.
     */
    const tree = buildTree(rows, levels, dimensions);
    const emitted: ReportRow[] = [];
    let truncated = false;
    let taken = 0;
    const ctx = contextOf(levels);

    const walk = (node: GroupNode, depth: number): void => {
      const level = sortedChildren(node, depth, ctx);
      truncated = truncated || level.dropped;

      for (const child of level.shown) {
        if (emitted.length >= limits.maxGroups) {
          truncated = true;
          return;
        }

        const leaf = depth === levels.length - 1;
        const shown = leaf
          ? child.rows.slice(0, Math.max(0, limits.maxRecords - taken))
          : [];
        if (leaf) {
          taken += shown.length;
          truncated = truncated || shown.length < child.rows.length;
        }

        emitted.push({
          keys: child.keys,
          values: valuesOf(measures, measureKeys, child.rows, filters),
          count: child.rows.length,
          level: depth,
          ...(leaf ? { records: shown.map((row) => recordOut(row)) } : {}),
        });
        if (!leaf) walk(child, depth + 1);
      }
    };

    walk(tree, 0);

    return {
      ...base,
      columns: [],
      rows: emitted,
      totals,
      completeGroups: !truncated,
    };
  }

  const wantsTotal = spec.shape.grandTotal !== false;
  const values = spec.shape.values;

  if (spec.shape.kind === 'summary') {
    const levels = spec.shape.groupBy;
    const tree = buildTree(rows, levels, dimensions);
    const emitted: ReportRow[] = [];
    let truncated = false;
    const ctx = contextOf(levels);
    const lastDimension = dimensions.get(levels[levels.length - 1]?.dimension ?? '');
    const nodeTree = isTreeDimension(lastDimension) ? input.trees?.[lastDimension.key] : undefined;

    const walk = (node: GroupNode, depth: number): void => {
      if (nodeTree && lastDimension && depth === levels.length - 1) {
        const outcome = walkTree({
          parent: node, depth, dimension: lastDimension, tree: nodeTree, ctx, values,
          showEmpty: lastDimension.tree?.showEmpty === true,
          room: () => limits.maxGroups - emitted.length,
          emit: (row) => emitted.push(row),
        });
        truncated = truncated || outcome.truncated;
        return;
      }
      const level = sortedChildren(node, depth, ctx);
      truncated = truncated || level.dropped;

      for (const child of level.shown) {
        if (emitted.length >= limits.maxGroups) {
          truncated = true;
          return;
        }

        const leaf = depth === levels.length - 1;
        if (leaf || levels[depth]?.subtotal === true) {
          emitted.push({
            keys: child.keys,
            values: valuesOf(measures, values, child.rows, filters),
            count: child.rows.length,
            level: depth,
            ...(leaf ? {} : { subtotal: true }),
          });
        }
        if (!leaf) walk(child, depth + 1);
      }
    };

    walk(tree, 0);

    return {
      ...base,
      columns: [],
      rows: emitted,
      totals: wantsTotal ? totalsOf(measures, values, rows, filters) : null,
      completeGroups: !truncated,
    };
  }

  const rowLevels = spec.shape.rows;
  const columnLevels = spec.shape.columns;

  const columnTree = buildTree(rows, columnLevels, dimensions);
  const columnPaths: ReportGroupKey[][] = [];
  let columnsDropped = false;
  const columnCtx = contextOf(columnLevels);
  // Os membros MOSTRADOS de cada dimensão de coluna — é contra eles que a coluna "Outros" se define.
  const shownColumnKeys = new Map<string, Set<string>>();
  const collectColumns = (node: GroupNode, depth: number): void => {
    const level = sortedChildren(node, depth, columnCtx);
    columnsDropped = columnsDropped || level.dropped;

    for (const child of level.shown) {
      const entry = child.keys[child.keys.length - 1];
      if (entry && entry.key !== REPORT_OTHERS_KEY) {
        const known = shownColumnKeys.get(entry.dimension) ?? new Set<string>();
        known.add(entry.key);
        shownColumnKeys.set(entry.dimension, known);
      }
      if (depth === columnLevels.length - 1) columnPaths.push(child.keys);
      else collectColumns(child, depth + 1);
    }
  };
  collectColumns(columnTree, 0);

  const columns = columnPaths.slice(0, limits.maxColumns);
  const columnsTruncated = columnsDropped || columnPaths.length > columns.length;

  const rowTree = buildTree(rows, rowLevels, dimensions);
  const emitted: ReportRow[] = [];
  let rowsTruncated = false;
  const rowCtx = contextOf(rowLevels);

  const walkRows = (node: GroupNode, depth: number): void => {
    const level = sortedChildren(node, depth, rowCtx);
    rowsTruncated = rowsTruncated || level.dropped;

    for (const child of level.shown) {
      if (emitted.length >= limits.maxGroups) {
        rowsTruncated = true;
        return;
      }

      const leaf = depth === rowLevels.length - 1;
      if (leaf || rowLevels[depth]?.subtotal === true) {
        const cells: Record<string, Record<string, number | null>> = {};
        for (const column of columns) {
          const inCell = child.rows.filter((row) => column.every((entry) =>
            belongsTo(row, entry, dimensions, shownColumnKeys)));
          cells[reportCellKey(column)] = valuesOf(measures, values, inCell, filters);
        }

        emitted.push({
          keys: child.keys,
          values: valuesOf(measures, values, child.rows, filters),
          cells,
          count: child.rows.length,
          level: depth,
          ...(leaf ? {} : { subtotal: true }),
        });
      }
      if (!leaf) walkRows(child, depth + 1);
    }
  };

  walkRows(rowTree, 0);

  const columnTotals: Record<string, Record<string, number | null>> = {};
  for (const column of columns) {
    const inColumn = rows.filter((row) => column.every((entry) =>
      belongsTo(row, entry, dimensions, shownColumnKeys)));
    columnTotals[reportCellKey(column)] = valuesOf(measures, values, inColumn, filters);
  }

  return {
    ...base,
    columns,
    rows: emitted,
    totals: wantsTotal ? totalsOf(measures, values, rows, filters) : null,
    columnTotals: wantsTotal ? columnTotals : undefined,
    completeGroups: !rowsTruncated && !columnsTruncated,
  };
};

/** O recorte que o leitor clicou: o caminho de grupos das LINHAS e, num pivô, o da COLUNA. */
export interface ReportDrillTarget {
  keys: ReportGroupKey[];
  column?: ReportGroupKey[];
}

export interface ReportDrillInput {
  spec: ReportSpec;
  /** As linhas já varridas, filtradas e hidratadas — as MESMAS que a agregação recebe. */
  rows: Record<string, unknown>[];
  target: ReportDrillTarget;
  measureFilters?: Record<string, ResolvedPredicate[]>;
  maxRecords?: number;
  /** As mesmas árvores da agregação: o nó clicado detalha a subárvore dele (#127). */
  trees?: Record<string, ReportTree>;
}

export interface ReportDrillResult {
  /** Os registros do recorte, no formato que atravessa a rede. */
  records: Record<string, unknown>[];
  /** Quantos registros o recorte tem — pode ser mais que `records`, quando o teto cortou. */
  matched: number;
}

/**
 * Desce um CAMINHO de grupos, nível a nível, com a MESMA árvore, ordem e corte da agregação.
 *
 * É o que faz o "Outros" de um Top N detalhar exatamente o que ele juntou: a chave residual não tem
 * valor próprio, e só a ordem e o limite do nível — recalculados aqui pela mesma `sortedChildren` —
 * dizem quem ficou de fora. Uma segunda regra de "quem é Outros" divergiria da primeira na próxima
 * mudança de ordenação, e o detalhe deixaria de bater com o número clicado.
 */
const descend = (
  spec: ReportSpec,
  rows: Record<string, unknown>[],
  path: ReportGroupKey[],
  filters: Record<string, ResolvedPredicate[]>,
  trees: Record<string, ReportTree> = {},
): Record<string, unknown>[] => {
  const dimensions = new Map((spec.dataset.dimensions ?? []).map((one) => [one.key, one]));
  const measures = spec.dataset.measures ?? [];
  let current = rows;
  const prefix: ReportGroupKey[] = [];

  for (const entry of path) {
    // O nó da árvore detalha a subárvore dele; o "direto", só o que aponta para ele (#127).
    const dimension = dimensions.get(entry.dimension);
    const tree = isTreeDimension(dimension) ? trees[dimension.key] : undefined;
    if (dimension && tree) {
      const members = entry.direct === true || !tree.nodes.has(entry.key) ? new Set([entry.key]) : reportSubtree(tree, entry.key);
      current = current.filter((row) => members.has(dimensionKeyOf(row, dimension).key));
      prefix.push(entry);
      if (current.length === 0) break;
      continue;
    }
    const level: ReportGroupLevel = { dimension: entry.dimension };
    const node = buildTree(current, [level], dimensions, prefix);
    const { shown } = sortedChildren(node, 0, { dimensions, measures, filters, levels: [level] });
    const match = shown.find((child) => lastKey(child) === entry.key);
    current = match ? match.rows : [];
    prefix.push(entry);
    if (current.length === 0) break;
  }
  return current;
};

/**
 * A ordem DECLARADA do detalhe (`presentation.drillDown.orderBy`), ou `null` quando não há nenhuma.
 *
 * Pelo valor CRU da dimensão, não pelo balde: dentro de um mês, os dias ainda têm ordem. A chave que
 * não é dimensão já foi avisada pela validação e aqui só é ignorada. Desempata pelo comparador dos
 * registros (`createdAt`, depois o id), para o corte do teto não depender da ordem do banco.
 */
const drillOrder = (spec: ReportSpec): ((left: Record<string, unknown>, right: Record<string, unknown>) => number) | null => {
  const dimensions = new Map((spec.dataset.dimensions ?? []).map((one) => [one.key, one]));
  const declared = spec.presentation?.drillDown?.orderBy;
  const orderBy = (Array.isArray(declared) ? declared : [])
    .filter((order) => dimensions.has(order?.dimension) && (order.dir === 'asc' || order.dir === 'desc'))
    .map((order) => ({ path: order.dimension, dir: order.dir }));
  if (orderBy.length === 0) return null;

  return deterministicRecordOrder<Record<string, unknown>>(
    orderBy,
    (row, key) => {
      const dimension = dimensions.get(key);
      return dimension ? reportDimensionValue(row, dimension) : getValueAtPath(row, parsePath(key));
    },
    (row) => (typeof row.id === 'string' ? row.id : ''),
  );
};

/**
 * Os REGISTROS de um grupo ou de uma célula — o detalhamento do número que o leitor clicou.
 *
 * Função pura, ao lado da agregação, pela mesma razão dela: o recorte tem de ser o MESMO que produziu
 * o número, com o balde de data no fuso da dimensão e o "Outros" do Top N, e uma reimplementação na
 * tela ou na callable erraria sozinha no dia em que o agregador mudasse.
 *
 * O pivô desce as duas trilhas sobre TODAS as linhas — as colunas do agregador são calculadas sobre o
 * relatório inteiro, não por linha — e fica com a interseção.
 */
export const drillReportRows = (input: ReportDrillInput): ReportDrillResult => {
  const filters = input.measureFilters ?? {};
  const maxRecords = input.maxRecords ?? DEFAULT_REPORT_AGGREGATE_LIMITS.maxRecords;
  const byRows = descend(input.spec, input.rows, input.target.keys, filters, input.trees);
  const column = input.target.column ?? [];
  const selected = column.length === 0
    ? byRows
    : (() => {
        const inColumn = new Set(descend(input.spec, input.rows, column, filters));
        return byRows.filter((row) => inColumn.has(row));
      })();

  // Ordena ANTES de cortar: o teto escolhe os primeiros da ordem declarada, não os primeiros lidos.
  const order = drillOrder(input.spec);
  const ordered = order ? [...selected].sort(order) : selected;

  return {
    records: ordered.slice(0, maxRecords).map((row) => recordOut(row)),
    matched: selected.length,
  };
};

