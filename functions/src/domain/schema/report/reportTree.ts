// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportTree.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportTree.ts
// é GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { FieldDefinition } from '../../entities/entitySchemas';
import { collectionPermissionId } from '../access/permission';
import { governingBypass, governingVisibility, visibilityLookupOf } from '../memberVisibility';
import { parsePath, resolvePath } from '../pathResolver';
import type { PathRoot } from '../pathResolver';
import { resolveQueryTable } from '../querySpec';
import type { SchemaContext } from '../screenEntity';
import { isRollupReport, rollupOfReport, rollupReportView, rollupSchemaContext } from './reportRollup';
import { REPORT_SNAPSHOT_DATASET_KIND } from './reportSpec';
import type { ReportDimension, ReportSpec } from './reportSpec';

/** O kernel em que uma dimensão passou a se abrir em árvore (#127). Antes, ela agrupava pela folha. */
export const REPORT_TREE_SINCE_KERNEL = '2.168.0';

/** O kernel em que quem vê só algumas raízes abre a árvore de uma tela que herda (#138). Antes, só quem via tudo. */
export const REPORT_TREE_BY_ROOT_SINCE_KERNEL = '2.173.0';

/**
 * Teto de NÓS lidos por árvore. A árvore é lida inteira a cada execução — é o que faz mover um nó valer sem
 * regravar registro —, e um plano de contas ou uma árvore de categorias cabe com folga. Na tela que herda de
 * uma raiz, o leitor parcial lê só a das raízes que vê, e o teto conta os nós delas (#138). Acima disto, recusa:
 * uma árvore cortada poria nós sob o pai errado, e o total do pai seria um número com o rótulo de outro.
 */
export const REPORT_TREE_MAX_NODES = 2000;

/**
 * O rótulo da linha "direto" — uma REFERÊNCIA de mensagem, que a tela e o arquivo do servidor traduzem pelo
 * mesmo `label` do grupo. O servidor que monta a linha não fala idioma nenhum.
 */
export const REPORT_TREE_DIRECT_LABEL = '@core.reports/tree.direct';

export const isTreeDimension = (dimension: ReportDimension | undefined): dimension is ReportDimension & { tree: NonNullable<ReportDimension['tree']> } =>
  dimension !== undefined && typeof dimension.tree === 'object' && dimension.tree !== null;

/** A dimensão de árvore que a dobra ABRE: o último nível de um `summary`. Fora dele, nenhuma. */
export const reportTreeDimension = (spec: ReportSpec): (ReportDimension & { tree: NonNullable<ReportDimension['tree']> }) | null => {
  if (spec.shape.kind !== 'summary') return null;
  const last = spec.shape.groupBy[spec.shape.groupBy.length - 1];
  const dimension = (spec.dataset.dimensions ?? []).find((one) => one.key === last?.dimension);
  return isTreeDimension(dimension) ? dimension : null;
};

interface TreeIssue {
  field: string;
  error: string;
  errorParams?: Record<string, string>;
  severity?: 'error' | 'warning';
}

/** Onde a dobra cita uma dimensão — o lugar em que a árvore não se abre é o que a recusa nomeia. */
const shapeUses = (spec: ReportSpec, key: string): boolean => {
  const shape = spec.shape;
  if (shape.kind === 'tabular') {
    return (shape.groupBy ?? []).some((level) => level.dimension === key) || (shape.columns ?? []).includes(key);
  }
  if (shape.kind === 'matrix') {
    return [...shape.rows, ...shape.columns].some((level) => level.dimension === key);
  }
  return shape.groupBy.slice(0, -1).some((level) => level.dimension === key);
};

/**
 * A forma — dispensa o esquema, e por isso o pacote também a cobra.
 *
 * A árvore só se abre no último nível de um resumo: num pivô ela seria uma coluna por nó de profundidades
 * misturadas, e um nível abaixo dela teria de se repetir sob cada ancestral. E lê a referência CRUA: a faixa,
 * o balde de data, a expressão e o Top N agrupariam outra coisa que não o nó.
 */
export const reportTreeShapeIssues = (spec: ReportSpec): TreeIssue[] => {
  const issues: TreeIssue[] = [];
  (spec.dataset.dimensions ?? []).forEach((dimension, index) => {
    if (!isTreeDimension(dimension)) return;
    const field = `dataset.dimensions[${index}].tree`;
    const params = { key: dimension.key };
    if (typeof dimension.tree.parentField !== 'string' || dimension.tree.parentField.trim() === '') {
      issues.push({ field: `${field}.parentField`, error: '@core.reports/dimension.tree.parent', errorParams: { ...params, field: '' } });
    }
    const plain = (dimension.expression ?? '').trim() === ''
      && (dimension.buckets ?? []).length === 0
      && dimension.granularity === undefined
      && dimension.limit === undefined
      && dimension.others !== true
      && (spec.dataset.kind ?? '') !== REPORT_SNAPSHOT_DATASET_KIND;
    if (!plain) issues.push({ field, error: '@core.reports/dimension.tree.plain', errorParams: params });
    const chart = spec.presentation?.chart?.splitBy === dimension.key;
    if (shapeUses(spec, dimension.key) || chart) {
      issues.push({ field, error: '@core.reports/dimension.tree.shape', errorParams: params });
    }
  });
  return issues;
};

/** A tela dos NÓS: a que o caminho da dimensão aponta, quando ela aponta para si mesma pelo `parentField`. */
export interface ReportTreeSource {
  collection: string;
  parentField: string;
  titleField: string;
}

/**
 * Os campos que podem ser o pai de uma árvore no caminho: as referências únicas, da tela que o caminho aponta,
 * a ela mesma. Vazio = o caminho não chega a uma tela que aponta para si.
 */
export const reportTreeParentFields = (
  ctx: SchemaContext,
  root: PathRoot,
  path: string,
): { collection: string; fields: FieldDefinition[] } | null => {
  if (path.trim() === '') return null;
  const resolution = resolvePath(ctx, root, parsePath(path));
  if (!resolution.valid || resolution.node.kind !== 'entity') return null;
  const collection = resolution.node.collection;
  const fields = (ctx.screens.get(collection)?.fields ?? [])
    .filter((field) => field.type === 'reference' && field.refEntity === collection && field.multi !== true);
  return { collection, fields };
};

export const reportTreeSource = (
  ctx: SchemaContext,
  root: PathRoot,
  dimension: ReportDimension,
): ReportTreeSource | null => {
  if (!isTreeDimension(dimension)) return null;
  const candidates = reportTreeParentFields(ctx, root, dimension.path);
  const parent = candidates?.fields.find((field) => field.key === dimension.tree.parentField);
  const screen = candidates ? ctx.screens.get(candidates.collection) : undefined;
  if (!candidates || !parent || !screen) return null;
  return { collection: candidates.collection, parentField: parent.key, titleField: screen.titleFieldKey };
};

/** Com o esquema: o caminho chega a UMA referência, e o `parentField` é uma referência daquela tela a ela mesma. */
export const reportTreeSchemaIssues = (spec: ReportSpec, ctx: SchemaContext, root: PathRoot): TreeIssue[] =>
  (spec.dataset.dimensions ?? []).flatMap((dimension, index) => {
    if (!isTreeDimension(dimension) || reportTreeSource(ctx, root, dimension)) return [];
    return [{
      field: `dataset.dimensions[${index}].tree.parentField`,
      error: '@core.reports/dimension.tree.parent',
      errorParams: { key: dimension.key, field: String(dimension.tree.parentField ?? '') },
    }];
  });

/**
 * Onde a dimensão do relatório é lida: o esquema e a raiz da coleção, ou os da tabela sintética do rollup —
 * a chave do grupo herda a referência do campo de origem, e o caminho chega à mesma tela de nós.
 */
export const reportTreeContext = (spec: ReportSpec, ctx: SchemaContext): { spec: ReportSpec; ctx: SchemaContext; root: PathRoot } | null => {
  if ((spec.dataset.kind ?? '') === REPORT_SNAPSHOT_DATASET_KIND) return null;
  if (isRollupReport(spec)) {
    const rollup = rollupOfReport(spec, ctx);
    if (!rollup) return null;
    const schema = rollupSchemaContext(ctx, spec.dataset.table, rollup);
    const view = rollupReportView(spec);
    const root = resolveQueryTable(view.dataset.table, schema)?.root;
    return root ? { spec: view, ctx: schema, root } : null;
  }
  const root = resolveQueryTable(spec.dataset.table, ctx)?.root;
  return root ? { spec, ctx, root } : null;
};

/**
 * O que ler a árvore exige: a leitura da tela dos nós e, onde ela restringe POR PESSOA, a supervisão. Um
 * ancestral escondido cortaria a cadeia, e a subárvore dele subiria calada para o nó de cima.
 *
 * A tela que HERDA de uma raiz não pede a supervisão (#138): ali a árvore mora dentro da raiz, e o servidor lê
 * a das raízes que o leitor vê — recusando a execução se um pai, mesmo assim, ficou de fora.
 */
export const reportTreePermissions = (spec: ReportSpec, ctx: SchemaContext): string[] => {
  const read = reportTreeContext(spec, ctx);
  const dimension = read ? reportTreeDimension(read.spec) : null;
  if (!read || !dimension) return [];
  const source = reportTreeSource(read.ctx, read.root, dimension);
  if (!source) return [];
  const lookup = visibilityLookupOf(ctx);
  const bypass = governingVisibility(lookup, source.collection)?.root ? null : governingBypass(lookup, source.collection);
  return [collectionPermissionId(source.collection, 'read'), ...(bypass ? [bypass] : [])];
};

/** Um nó como o servidor o leu: o id, o pai (ou nenhum) e o título. */
export interface ReportTreeNodeInput {
  id: string;
  parent: string | null;
  title: string;
}

export interface ReportTree {
  /** Por id: o pai e o título. O pai que não está na árvore vira raiz — o registro dele pode ter sido apagado. */
  nodes: ReadonlyMap<string, { parent: string | null; title: string }>;
  /** Os filhos de cada nó; `null` são as raízes. */
  children: ReadonlyMap<string | null, readonly string[]>;
}

/**
 * Monta a árvore, ou devolve o nó em que ela dá volta. O ciclo é RECUSA: subir por ele não termina, e cortar
 * em algum ponto escolheria um pai ao acaso.
 */
export const buildReportTree = (input: readonly ReportTreeNodeInput[]): { ok: true; tree: ReportTree } | { ok: false; cycle: string } => {
  const nodes = new Map(input.map((node) => [node.id, { parent: node.parent, title: node.title }] as const));
  const children = new Map<string | null, string[]>();
  for (const [id, node] of nodes) {
    const parent = node.parent !== null && nodes.has(node.parent) && node.parent !== id ? node.parent : null;
    if (node.parent === id) return { ok: false, cycle: node.title || id };
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }

  const settled = new Set<string>();
  for (const start of nodes.keys()) {
    const path = new Set<string>();
    let current: string | null = start;
    while (current !== null && !settled.has(current)) {
      if (path.has(current)) return { ok: false, cycle: nodes.get(current)?.title || current };
      path.add(current);
      const parent: string | null = nodes.get(current)?.parent ?? null;
      current = parent !== null && nodes.has(parent) ? parent : null;
    }
    for (const id of path) settled.add(id);
  }
  return { ok: true, tree: { nodes, children } };
};

/** O nó e todos abaixo dele. */
export const reportSubtree = (tree: ReportTree, id: string): Set<string> => {
  const found = new Set<string>([id]);
  const pending = [id];
  while (pending.length > 0) {
    const current = pending.pop() as string;
    for (const child of tree.children.get(current) ?? []) {
      if (found.has(child)) continue;
      found.add(child);
      pending.push(child);
    }
  }
  return found;
};

/** Os ancestrais de um nó, do pai para a raiz — sem ele mesmo. */
export const reportAncestors = (tree: ReportTree, id: string): string[] => {
  const found: string[] = [];
  let current = tree.nodes.get(id)?.parent ?? null;
  while (current !== null && tree.nodes.has(current) && !found.includes(current)) {
    found.push(current);
    current = tree.nodes.get(current)?.parent ?? null;
  }
  return found;
};
