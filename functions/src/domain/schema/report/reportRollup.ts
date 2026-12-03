// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportRollup.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportRollup.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { FieldDefinition } from '../../entities/entitySchemas';
import { collectionPermissionId } from '../access/permission';
import { governingBypass, governingVisibility, visibilityLookupOf } from '../memberVisibility';
import type { RollupSpec } from '../rollupSpec';
import type { SchemaContext, SchemaScreen } from '../screenEntity';
import { isAggregateMeasure, REPORT_ROLLUP_DATASET_KIND, reportPaths, reportSourceCollections } from './reportSpec';
import type { ReportSpec } from './reportSpec';

/**
 * O relatório sobre um ROLLUP (#62): `dataset.kind: 'rollup'`, `dataset.table` = a coleção, `dataset.rollup`
 * = o nome do rollup declarado na tela dela. Cada linha é um GRUPO já somado pelo kernel — exato em qualquer
 * volume, porque ninguém varre os registros.
 *
 * Como a série de instantâneos, o rollup é visto como relatório de COLEÇÃO sobre uma coleção sintética
 * (`rollupSchemaScreen`): as chaves do grupo herdam a definição do campo de origem — a lista de opções, a
 * referência —, para que o grupo apareça pelo rótulo; as medidas são números. Dali em diante é o caminho de
 * sempre: filtros, dimensões calculadas, agregador, gráficos.
 *
 * O que muda é o que uma medida do relatório SIGNIFICA sobre essas linhas, e daí as recusas
 * (`rollupReportIssues`): a linha é um grupo, não um registro. Contar linhas contaria grupos — quem quer
 * registros soma a contagem do rollup. E a média das linhas seria média de somas; a média de verdade é uma
 * medida calculada, a soma dividida pela contagem.
 */
export { REPORT_ROLLUP_DATASET_KIND };

/** O kernel a partir do qual o relatório lê um rollup. */
export const REPORT_ROLLUPS_SINCE_KERNEL = '2.158.0';

/**
 * O kernel a partir do qual o relatório de um rollup numa tela que herda abre para quem NÃO supervisiona a
 * raiz, com os grupos das raízes que ele vê (#103). Um anterior recusa — falha fechada, nada vaza —, e por
 * isso o pacote não é obrigado a exigi-lo: só a extensão que conta com o relatório aberto a todos o declara.
 */
export const REPORT_ROLLUPS_BY_ROOT_SINCE_KERNEL = '2.160.0';

/** O prefixo da tabela sintética — nenhuma coleção começa por ele, porque nome de coleção não leva `:`. */
const ROLLUP_TABLE_PREFIX = `${REPORT_ROLLUP_DATASET_KIND}:`;

export const isRollupReport = (spec: ReportSpec): boolean => spec.dataset.kind === REPORT_ROLLUP_DATASET_KIND;

/** A tabela SINTÉTICA do rollup — o nome com que ele entra no esquema e na lista de fontes da autoria. */
export const rollupReportTable = (collection: string, rollup: string): string =>
  `${ROLLUP_TABLE_PREFIX}${collection}#${rollup}`;

/** A coleção e o rollup de uma tabela sintética, ou `null` quando ela não é de rollup. */
export const parseRollupReportTable = (table: string): { collection: string; rollup: string } | null => {
  if (!table.startsWith(ROLLUP_TABLE_PREFIX)) return null;
  const rest = table.slice(ROLLUP_TABLE_PREFIX.length);
  const hash = rest.indexOf('#');
  if (hash <= 0 || hash === rest.length - 1) return null;
  return { collection: rest.slice(0, hash), rollup: rest.slice(hash + 1) };
};

/** Tolera o que não é texto: a validação roda sobre o relatório malformado também, e não pode lançar. */
export const isRollupReportTable = (table: unknown): boolean =>
  typeof table === 'string' && parseRollupReportTable(table) !== null;

/** O rollup que o relatório lê, como a tela o declara agora — ou `undefined` quando ela não o declara mais. */
export const rollupOfReport = (spec: ReportSpec, ctx: SchemaContext): RollupSpec | undefined =>
  isRollupReport(spec)
    ? ctx.screens.get(spec.dataset.table)?.rollups?.find((rollup) => rollup.name === spec.dataset.rollup)
    : undefined;

/** O rótulo da medida: o declarado; senão o do campo somado; e a contagem, pelo que ela conta. */
const measureLabel = (rollup: RollupSpec['measures'][number], fields: readonly FieldDefinition[]): string => {
  if (rollup.label) return rollup.label;
  if (rollup.op === 'count') return '@core.reports/rollup.field.records';
  return fields.find((field) => field.key === rollup.field)?.label ?? rollup.key;
};

/**
 * A tela sintética do rollup: as chaves do grupo, cada uma com a definição do campo de origem, e as medidas
 * como número. O título é o da coleção — quem distingue dois rollups dela é o rótulo dele, na lista de fontes.
 */
export const rollupSchemaScreen = (collection: string, rollup: RollupSpec, ctx: SchemaContext): SchemaScreen => {
  const table = rollupReportTable(collection, rollup.name);
  const source = ctx.screens.get(collection);
  const sourceFields = source?.fields ?? [];
  const fields: FieldDefinition[] = [];
  for (const key of rollup.groupBy) {
    const field = sourceFields.find((one) => one.key === key);
    fields.push({
      ...(field ?? {}),
      key,
      label: field?.label ?? key,
      type: field?.type ?? 'text',
      required: false,
      order: fields.length,
      origin: 'builtin',
      // Derivação e regra não têm sentido numa linha que ninguém grava; a definição fica só pelo rótulo.
      logic: null,
      aggregation: null,
      rules: null,
    });
  }
  for (const measure of rollup.measures) {
    if (fields.some((field) => field.key === measure.key)) continue;
    const field = sourceFields.find((one) => one.key === measure.field);
    fields.push({
      key: measure.key,
      label: measureLabel(measure, sourceFields),
      type: measure.op === 'sum' && field?.type === 'currency' ? 'currency' : 'number',
      required: false,
      order: fields.length,
      origin: 'builtin',
    });
  }
  const title = source?.titlePlural || source?.titleSingular || collection;
  return {
    id: table,
    collection: table,
    titleSingular: rollup.label || title,
    titlePlural: rollup.label || title,
    titleFieldKey: rollup.groupBy[0] ?? '',
    fields,
  };
};

/** O esquema com a tabela sintética do rollup — é contra ele que o relatório é validado e desenhado. */
export const rollupSchemaContext = (ctx: SchemaContext, collection: string, rollup: RollupSpec): SchemaContext => {
  const screen = rollupSchemaScreen(collection, rollup, ctx);
  return { ...ctx, screens: new Map([...ctx.screens, [screen.collection ?? screen.id, screen]]) };
};

/**
 * O relatório do rollup visto como relatório de COLEÇÃO — a tabela sintética. É essa vista que passa pela
 * validação, pelo filtro e pelo agregador de sempre.
 */
export const rollupReportView = (spec: ReportSpec): ReportSpec => {
  if (!isRollupReport(spec)) return spec;
  const { rollup, ...dataset } = spec.dataset;
  return { ...spec, dataset: { ...dataset, kind: undefined, table: rollupReportTable(spec.dataset.table, rollup ?? '') } };
};

/** O relatório gravado a partir da tabela sintética que a autoria escolheu. */
export const rollupDatasetOf = (table: string): { kind: string; table: string; rollup: string } | null => {
  const parsed = parseRollupReportTable(table);
  return parsed ? { kind: REPORT_ROLLUP_DATASET_KIND, table: parsed.collection, rollup: parsed.rollup } : null;
};

export interface RollupReportIssue {
  field: string;
  error: string;
  errorParams?: Record<string, string>;
}

/**
 * O que um relatório sobre um rollup não pode pedir, porque a linha é um GRUPO. Recebe a VISTA (a tabela
 * sintética) ou o relatório gravado: as duas formas chegam aqui — a autoria valida a vista, o pacote, o spec.
 */
export const rollupReportIssues = (spec: ReportSpec): RollupReportIssue[] => {
  const viewing = isRollupReport(spec) || isRollupReportTable(spec.dataset?.table);
  if (!viewing) return [];
  const issues: RollupReportIssue[] = [];
  if (isRollupReport(spec) && !(spec.dataset.rollup ?? '').trim()) {
    issues.push({ field: 'dataset.rollup', error: '@core.reports/rollup.name-missing' });
  }
  if ((spec.dataset.related ?? []).length > 0) {
    issues.push({ field: 'dataset.related', error: '@core.reports/rollup.related' });
  }
  // O grupo guarda o id do apontado, não o registro dele: atravessar a referência (`company.city`) leria
  // um campo que a linha não tem, e o grupo cairia em "vazio" sem aviso. O rótulo do apontado a tela já
  // mostra pela própria chave.
  for (const path of reportPaths(spec)) {
    if (path.includes('.')) issues.push({ field: 'dataset', error: '@core.reports/rollup.path-hop', errorParams: { path } });
  }
  (Array.isArray(spec.dataset.measures) ? spec.dataset.measures : []).forEach((measure, index) => {
    if (!measure || !isAggregateMeasure(measure)) return;
    if (measure.op === 'count' && measure.distinct !== true) {
      issues.push({ field: `dataset.measures[${index}].op`, error: '@core.reports/rollup.measure-count', errorParams: { measure: measure.key } });
    }
    if (measure.op === 'avg') {
      issues.push({ field: `dataset.measures[${index}].op`, error: '@core.reports/rollup.measure-avg', errorParams: { measure: measure.key } });
    }
  });
  return issues;
};

/**
 * TODA permissão que ler o relatório do rollup exige — ou `null` quando a tela não declara mais o rollup:
 * falha FECHADA, quem chama recusa.
 *
 * Onde a tela restringe quem lê cada registro POR PESSOA (`userFields`), o grupo mistura donos, e a leitura
 * da coleção não basta: entra a supervisão (`<coleção>.read-all`, ou a `bypassPermission` declarada). Sem
 * ela, o vendedor que só vê as próprias vendas leria o total de todas.
 *
 * Numa tela que HERDA, o rollup é separado por raiz (#103), e cada grupo é de uma carteira só: a leitura da
 * coleção basta, e o servidor entrega a cada um os grupos das raízes que ele vê. Herança que não resolve
 * continua pedindo a supervisão — não há raiz para separar.
 *
 * As referências que uma dimensão atravessa (`company.name`) cobram a leitura delas, como em qualquer
 * relatório.
 */
export const rollupReportPermissions = (spec: ReportSpec, ctx: SchemaContext): string[] | null => {
  const rollup = rollupOfReport(spec, ctx);
  if (!rollup) return null;
  const collection = spec.dataset.table;
  const view = rollupReportView(spec);
  const hops = reportSourceCollections(view, rollupSchemaContext(ctx, collection, rollup))
    .filter((table) => table !== view.dataset.table)
    .map((table) => collectionPermissionId(table, 'read'));
  const own = spec.access?.permission?.trim();
  const lookup = visibilityLookupOf(ctx);
  const perRoot = rollup.byRoot === true && Boolean(governingVisibility(lookup, collection)?.root);
  const bypass = perRoot ? null : governingBypass(lookup, collection);
  return [...new Set([
    ...(own ? [own] : []),
    collectionPermissionId(collection, 'read'),
    ...(bypass ? [bypass] : []),
    ...hops,
  ])];
};
