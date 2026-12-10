// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportDraftGrammar.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportDraftGrammar.ts
// é GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { NUMERIC_AGGREGATION_OPS } from '../fieldRules';
import { FIELD_EXPRESSION_FUNCTION_NAMES, FIELD_EXPRESSION_OPERATOR_FUNCTIONS } from '../fieldExpression';
import { QUERY_OPERATORS } from '../querySpec';
import { REPORT_CAPABILITIES } from './reportCapabilities';
import { REPORT_PERIOD_UNITS, REPORT_PERIODS, REPORT_PROMPT_PERIOD_CONTROL } from './reportPeriod';
import {
  REPORT_CHART_KINDS,
  REPORT_GRANULARITIES,
  REPORT_HIGHLIGHT_OPS,
  REPORT_HIGHLIGHT_TONES,
  REPORT_SPEC_VERSION,
} from './reportSpec';

const list = (values: readonly string[]): string => values.map((value) => JSON.stringify(value)).join(' | ');

/**
 * O que a IA aprende de cada capacidade do relatório — uma linha por token de `REPORT_CAPABILITIES`.
 *
 * Existe porque o rascunho por IA tinha a SUA descrição do relatório, escrita à mão no prompt, e ela
 * ficou para trás no primeiro recurso novo: o filtro fixo existia, o prompt não o ensinava, e "as
 * faturas em aberto" virava "todas as faturas". Aqui cada capacidade TEM de aparecer — há teste —, e
 * a lista de valores de cada uma vem da constante que o executor lê, nunca de uma cópia.
 *
 * `null` é uma decisão, não um esquecimento: a capacidade existe mas não é do rascunho (a exportação
 * é escolha de quem lê; o detalhamento já vem ligado — só as COLUNAS dele são ensinadas, porque "o que
 * aparece quando clico" é coisa que o pedido diz).
 */
export const REPORT_DRAFT_TEACHING: Readonly<Record<string, string | null>> = {
  'dataset.collection':
    `"dataset.table" is one collection below. "dataset.where" is the FIXED filter: [{ "path": "<field>", "op": ${list(QUERY_OPERATORS)}, "value": { "kind": "Literal", "value": <value> } }] — "exists" takes no value.`,
  'dataset.includeWhen':
    '"dataset.includeWhen" is a filter EXPRESSION on the record, true keeps it — for what "where" cannot say: two fields compared, a date relative to today, an "or". Fields by key, a reference navigated as "<refField>.<field>".',
  'dataset.related':
    '"dataset.related": [{ "table": "<other collection>", "via": "<its reference field pointing to dataset.table>", "mode": "with" | "without", "where"?: [...], "includeWhen"?: "<expression on the OTHER record>" }] keeps only records that have — or have NO — such records: clients without orders in the last 90 days, contracts with an overdue installment.',
  'dataset.dimension.expression':
    'A computed dimension: { "key", "label", "expression": "<expression on the record>" } instead of "path" — e.g. days overdue.',
  'dimension.buckets':
    'Numeric ranges on a dimension: "buckets": [{ "key": "<id>", "label": "<text>", "lt": <exclusive upper limit> }, …], the last without "lt" — e.g. aging 0–30, 31–60, 61–90, 90+.',
  'dimension.granularity':
    `A date dimension groups by "granularity": ${list(REPORT_GRANULARITIES)}.`,
  'dimension.sort.measure':
    'Top N: on a dimension, "sort": { "by": "<measure key>", "dir": "desc" } with "limit": <n>.',
  'dimension.others':
    'With "limit", "others": true keeps the rest as one "Others" group, so the rows still add up to the total.',
  'dimension.tree':
    'A reference to a screen that points to ITSELF (a chart of accounts, a category tree) can open as a tree: "tree": { "parentField": "<the reference field, on that screen, to the parent node>" }, optionally "showEmpty": true. Each node row totals everything under it, and a node with records of its own gets a "direct" row. Only on the LAST level of a "summary" groupBy, on the plain reference path — no buckets, granularity, expression, limit or others.',
  'measure.aggregate':
    `A measure: { "key", "label", "op": ${list(NUMERIC_AGGREGATION_OPS)}, "path": "<numeric field>" } — "count" takes no path.`,
  'measure.distinct':
    '"distinct": true on a "count" with "path" counts different values instead of records.',
  'measure.filter':
    'A measure restricted on its own: "filter": [<same predicates as dataset.where>] — e.g. the paid total next to the total.',
  'measure.filter.prompt':
    'A measure filter may compare with the READER\'s answer: "value": { "kind": "Prompt", "key": "<prompt key>" } — the prompt must be "required". On a period prompt add "bound": "from" (its first day) or "until" (the day after its last): "before the period" is "op": "lt" with "from"; "in the period" is "gte" "from" and "lt" "until". It is how one row shows the balance before, the movement and the balance after.',
  'measure.computed':
    'A computed measure: { "key", "label", "kind": "computed", "expression": "<expression on OTHER measure keys>" } — a ratio, a percentage, an average ticket. It never sees the record.',
  'shape.tabular':
    '"tabular" lists records: { "kind": "tabular", "columns": ["<dimension key>", …] }.',
  'shape.tabular.group':
    'A tabular list split into groups that frame the records: "groupBy": [{ "dimension": "<key>" }].',
  'shape.summary':
    '"summary" answers totals by group: { "kind": "summary", "groupBy": [{ "dimension": "<key>" }, …], "values": ["<measure key>", …] }.',
  'shape.matrix':
    '"matrix" crosses two groupings: { "kind": "matrix", "rows": [{ "dimension": "<key>" }], "columns": [{ "dimension": "<key>" }], "values": ["<measure key>"] }.',
  'shape.subtotal':
    'A grouping level takes "subtotal": true.',
  'presentation.chart':
    `"presentation.chart": { "kind": ${list(REPORT_CHART_KINDS)} } — it draws the first grouping level; a tabular list without groupBy has no chart.`,
  'presentation.chart.split':
    '"splitBy": "<dimension key>" in the chart turns a second grouping into the legend.',
  'presentation.highlight':
    `"presentation.highlight": [{ "measure": "<key>", "op": ${list(REPORT_HIGHLIGHT_OPS)}, "value": <number>, "tone": ${list(REPORT_HIGHLIGHT_TONES)} }] — for "mark in red when…".`,
  'presentation.prompt':
    `"presentation.prompts": filters the READER answers: [{ "key", "label", "path", "op": ${list(QUERY_OPERATORS)} }] — use them when the request says "by client of my choice", never for a fixed restriction.`,
  'presentation.prompt.period':
    `A relative period the reader picks: { "key", "label", "path": "<date field>", "op": "eq", "control": "${REPORT_PROMPT_PERIOD_CONTROL}", "default": { "kind": "Literal", "value": ${list(REPORT_PERIODS)} } } — "this month", "last 30 days" go here.`,
  'dataset.prompt.open-start':
    '"openStart": true on a period prompt reads every row up to the END of the period, not only the period: use it with measures that compare with its "from" bound (opening balance, movement, closing balance).',
  'presentation.prompt.period.relative':
    `Beyond the named periods, "last-<n>-<unit>" ends with the current period, inclusive ("last-12-months"), and "previous-<n>-<unit>" is the n closed periods before it; unit ${list(REPORT_PERIOD_UNITS)}. Days roll back from today; weeks (Monday), months, quarters and years are whole calendar periods. "periods": ["last-15-days", "last-12-months", "this-year"] restricts and orders what the reader's picker offers.`,
  'presentation.prompt.default':
    'A prompt\'s "default": { "kind": "Literal", "value": <value> } answers it when the reader does not.',
  'presentation.prompt.container':
    '"fromContainer": true on a prompt whose path is a reference to the screen marked as the working container starts it at the record chosen in the top bar; with "All of mine" it falls back to its "default". Use it with "required": true for a report that only makes sense for one container ("the statement of an account").',
  'presentation.prompt.required':
    '"required": true on a prompt makes the reader answer before it runs.',
  'presentation.fields.format':
    'A tabular column over a currency field already shows money. Any other number is shown as stored; to format one, "presentation.fields": { "<dimension key>": { "format": { "kind": "currency" | "integer" | "percent" | "number", "decimals"?: <n> } } } — only when the request asks for it ("the quantity with two decimals").',
  'presentation.drilldown': null,
  'presentation.drilldown.columns':
    '"presentation.drillDown": { "columns": ["<dimension key>", …], "orderBy": [{ "dimension": "<key>", "dir": "asc" | "desc" }] } — the columns and order of the records listed when the reader clicks a figure, only when the request says what to see there ("show the month and the amount of each invoice"). Dimension keys only: a field shown only there is still declared as a dimension. The list always starts with the record\'s title, so never declare a dimension only to name the record; without `columns`, the title is followed by the other dimensions and the field of each measure.',
  // A série de instantâneos depende de uma automação que tire as fotos: o rascunho descreve uma pergunta
  // sobre os registros, e propor uma série sem fotos seria um relatório vazio.
  'dataset.snapshot': null,
  // O rollup é declarado na TELA, e o rascunho não vê quais rollups o escritório tem: propor um seria inventar
  // o nome. A pergunta sobre os registros continua sendo o caminho do rascunho.
  'dataset.rollup': null,
  // Quem pode abrir é decisão de quem administra o escritório, com aval no salvamento (#33) — nunca de um
  // rascunho que a IA propõe a partir de uma frase.
  'access.restricted': null,
  'export.csv': null,
  'export.filename': null,
  'export.pdf': null,
  'export.xlsx': null,
};

/**
 * A gramática do `ReportSpec` que a IA recebe, MONTADA a partir de `REPORT_DRAFT_TEACHING`, na ordem
 * de `REPORT_CAPABILITIES` — a ordem que o executor anuncia.
 */
export const reportDraftGrammar = (): string => [
  `ReportSpec: { "v": ${REPORT_SPEC_VERSION}, "dataset": { "table", "where"?, "includeWhen"?, "dimensions": [{ "key", "path", "label" }], "measures": [...] }, "shape": {...}, "presentation"?: {...} }`,
  'Keys are identifiers (letters, digits, _); "shape" and "presentation" cite dimensions and measures by KEY, never by path.',
  '',
  ...REPORT_CAPABILITIES
    .map((capability) => REPORT_DRAFT_TEACHING[capability])
    .filter((line): line is string => typeof line === 'string')
    .map((line) => `- ${line}`),
  '',
  `Expressions: functions ${[...FIELD_EXPRESSION_FUNCTION_NAMES, ...FIELD_EXPRESSION_OPERATOR_FUNCTIONS].sort().join(', ')}; operators + - * / == != > >= < <= and or not, "? :".`,
].join('\n');
