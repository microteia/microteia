// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportCapabilities.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportCapabilities.ts
// é GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { isNamedReportPeriod, REPORT_PROMPT_PERIOD_CONTROL } from './reportPeriod';
import { promptOpensStart } from './reportPromptOperand';
import { DEFAULT_REPORT_DATASET_KIND, isAggregateMeasure, isComputedDimension, isReportPromptOperand } from './reportSpec';
import type { ReportGroupLevel, ReportPrompt, ReportSpec } from './reportSpec';

/**
 * As capacidades que ESTE kernel sabe executar.
 *
 * A lista só CRESCE — há teste. É ela que permite a um relatório escrito com o SDK de 2031, mas que
 * só usa o que 2026 sabia fazer, rodar num kernel de 2026: o carimbo de versão do pacote seria
 * grosso demais para essa pergunta, porque recusaria a extensão inteira por causa de um recurso que
 * ela nem chegou a usar.
 */
export const REPORT_CAPABILITIES: readonly string[] = [
  'access.restricted',
  'dataset.collection',
  'dataset.dimension.expression',
  'dataset.includeWhen',
  'dataset.prompt.open-start',
  'dataset.related',
  'dataset.rollup',
  'dataset.snapshot',
  'dimension.buckets',
  'dimension.granularity',
  'dimension.others',
  'dimension.sort.measure',
  'dimension.tree',
  'export.csv',
  'export.filename',
  'export.pdf',
  'export.xlsx',
  'measure.aggregate',
  'measure.computed',
  'measure.distinct',
  'measure.filter',
  'measure.filter.prompt',
  'presentation.chart',
  'presentation.chart.split',
  'presentation.drilldown',
  'presentation.drilldown.columns',
  'presentation.fields.format',
  'presentation.highlight',
  'presentation.prompt',
  'presentation.prompt.container',
  'presentation.prompt.default',
  'presentation.prompt.period',
  'presentation.prompt.period.relative',
  'presentation.prompt.required',
  'shape.matrix',
  'shape.subtotal',
  'shape.summary',
  'shape.tabular',
  'shape.tabular.group',
];

/** O filtro de período que pede mais do que os nomeados: `periods` declarado, ou um padrão parametrizado. */
const usesRelativePeriod = (prompt: ReportPrompt): boolean =>
  (Array.isArray(prompt.periods) && prompt.periods.length > 0)
  || (prompt.default?.kind === 'Literal' && !isNamedReportPeriod(prompt.default.value));

const anySubtotal = (levels: ReportGroupLevel[]): boolean =>
  levels.some((level) => level.subtotal === true);

/**
 * As capacidades que o spec de fato usa. É DERIVADA: o autor nunca a escreve, e o portão do pacote
 * reprova a divergência entre `spec.requires` e esta função.
 *
 * Emite deliberadamente tokens que `REPORT_CAPABILITIES` ainda NÃO tem (`dataset.join`,
 * `schedule`). É esse descompasso que faz o kernel recusar pelo NOME do recurso que
 * lhe falta, em vez de somar sem ele e devolver um número diferente com o mesmo rótulo.
 *
 * O mesmo vale para a propriedade que o contrato PREVÊ e este kernel ainda não lê — `shape.limit`,
 * `presentation.fields` (menos o `format`), o alvo do detalhamento, um controle de filtro que não seja o de período e a
 * ordenação por rótulo. Antes disso elas eram
 * no-ops silenciosos: o autor declarava e nada acontecia, sem uma palavra em lugar nenhum. Emitir o
 * token põe cada uma no MESMO caminho de aviso que já existia, e o dia em que uma delas for
 * executada é o dia em que ela entra em `REPORT_CAPABILITIES` e o aviso some sozinho.
 */
export const deriveReportRequires = (spec: ReportSpec): string[] => {
  const required = new Set<string>();

  required.add(`dataset.${spec.dataset.kind ?? DEFAULT_REPORT_DATASET_KIND}`);
  // A PORTA (#33). Um kernel que não a conhece roda o relatório como um comum — cobrando a leitura das
  // coleções de quem abre, o que é seguro —, e o token faz ele dizer que a porta se perdeu.
  if (spec.access?.restricted === true) required.add('access.restricted');
  // O filtro por expressão pede token PRÓPRIO, e sob `dataset.` de propósito: um kernel que não o
  // execute somaria justamente as linhas que ele exclui, com o mesmo rótulo no total.
  if ((spec.dataset.includeWhen ?? '').trim() !== '') required.add('dataset.includeWhen');
  // Sob `dataset.` pelo mesmo motivo: o kernel que não o conhece contaria TODOS os registros, com e sem
  // relacionado, sob o título de quem pediu só os sem pedido.
  if ((spec.dataset.related ?? []).length > 0) required.add('dataset.related');

  // Ordenar pelo valor de uma MEDIDA é o Top N, e é executado; ordenar pelo rótulo continua só
  // previsto. São dois tokens porque são duas respostas — um só faria o kernel que sabe a primeira
  // anunciar também a segunda.
  const measureKeys = new Set((spec.dataset.measures ?? []).map((measure) => measure.key));
  for (const dimension of spec.dataset.dimensions ?? []) {
    if (dimension.granularity !== undefined) required.add('dimension.granularity');
    // Calculada RECUSA num kernel que não a conhece: ele leria o `path` vazio e poria tudo num grupo
    // só. Faixa só AVISA: sem ela o agrupamento é pelo valor cru, e os números continuam certos.
    if (isComputedDimension(dimension)) required.add('dataset.dimension.expression');
    if ((dimension.buckets ?? []).length > 0) required.add('dimension.buckets');
    const by = dimension.sort?.by;
    if (by !== undefined && by !== 'key') {
      required.add(measureKeys.has(by) ? 'dimension.sort.measure' : 'dimension.sort.by');
    }
    if (dimension.others === true) required.add('dimension.others');
    // A árvore só AVISA: o kernel que não a conhece agrupa pela folha, e cada número segue certo — falta só
    // a soma de cada ramo.
    if (typeof dimension.tree === 'object' && dimension.tree !== null) required.add('dimension.tree');
  }

  for (const measure of spec.dataset.measures ?? []) {
    if (!isAggregateMeasure(measure)) {
      required.add(`measure.${measure.kind}`);
      continue;
    }
    required.add('measure.aggregate');
    if (measure.filter && measure.filter.length > 0) required.add('measure.filter');
    // Token PRÓPRIO, e não só `measure.filter`: o kernel anterior sabe filtrar a medida, mas leria o
    // operando como um tipo desconhecido — `undefined` — e somaria as linhas erradas com o mesmo rótulo.
    if ((measure.filter ?? []).some((predicate) => isReportPromptOperand(predicate.value))) {
      required.add('measure.filter.prompt');
    }
    if (measure.distinct === true) required.add('measure.distinct');
  }

  required.add(`shape.${spec.shape.kind}`);
  // A lista AGRUPADA é um token próprio, e não `shape.tabular` sozinho: um kernel que só saiba a
  // lista corrida precisa dizer que a quebra em grupos se perdeu. Sem o token ele desenharia a lista
  // toda corrida, com o total certo — e nada na tela dizendo que os grupos sumiram.
  if (spec.shape.kind === 'tabular' && (spec.shape.groupBy ?? []).length > 0) {
    required.add('shape.tabular.group');
    if (anySubtotal(spec.shape.groupBy ?? [])) required.add('shape.subtotal');
  }
  if (spec.shape.kind === 'summary' && anySubtotal(spec.shape.groupBy)) required.add('shape.subtotal');
  if (spec.shape.kind === 'matrix'
    && (anySubtotal(spec.shape.rows) || anySubtotal(spec.shape.columns))) {
    required.add('shape.subtotal');
  }

  if ('limit' in spec.shape && spec.shape.limit !== undefined) required.add('shape.limit');

  if (spec.presentation?.chart) required.add('presentation.chart');
  if (spec.presentation?.chart?.splitBy !== undefined) required.add('presentation.chart.split');
  if ((spec.presentation?.prompts ?? []).length > 0) required.add('presentation.prompt');

  for (const prompt of spec.presentation?.prompts ?? []) {
    if (prompt.control === REPORT_PROMPT_PERIOD_CONTROL) required.add('presentation.prompt.period');
    else if (prompt.control !== undefined) required.add('presentation.prompt.control');
    // Token PRÓPRIO: o kernel anterior ignorava o período que não conhecia e rodava o relatório sem
    // recorte. Com ele, o kernel avisa pelo nome do recurso que lhe falta.
    if (prompt.control === REPORT_PROMPT_PERIOD_CONTROL && usesRelativePeriod(prompt)) {
      required.add('presentation.prompt.period.relative');
    }
    if (prompt.required === true) required.add('presentation.prompt.required');
    if (prompt.default !== undefined) required.add('presentation.prompt.default');
    // AVISA num kernel que não o conhece: o filtro abre vazio, como antes da #120, e o número não muda —
    // o container de trabalho já recorta os dados (#107).
    if (prompt.fromContainer === true) required.add('presentation.prompt.container');
    // Sob `dataset.`, embora o filtro more em `presentation`: o kernel que não o conhece recorta o início
    // do período, e o relatório que somava desde o começo devolve só o período com o mesmo título.
    if (promptOpensStart(prompt)) required.add('dataset.prompt.open-start');
  }

  if ((spec.presentation?.highlight ?? []).length > 0) required.add('presentation.highlight');
  // O FORMATO de uma coluna tem token próprio porque é o único de `presentation.fields` executado (#135).
  // O resto (`label`, `align`, `width`, `hidden`) continua sob `presentation.fields`, e continua
  // avisando: um token só faria o kernel que formata anunciar também a coluna escondida que ele mostra.
  for (const field of Object.values(spec.presentation?.fields ?? {})) {
    if (field?.format !== undefined) required.add('presentation.fields.format');
    if (Object.keys(field ?? {}).some((property) => property !== 'format')) required.add('presentation.fields');
  }
  if (spec.presentation?.drillDown?.enabled === true) required.add('presentation.drilldown');
  // Token PRÓPRIO, e nunca o `presentation.drilldown`: o kernel anterior sabe detalhar e mostraria
  // todas as dimensões, em silêncio. Com ele, o aviso diz pelo nome o que lhe falta.
  const drill = spec.presentation?.drillDown;
  if ((Array.isArray(drill?.columns) && drill.columns.length > 0)
    || (Array.isArray(drill?.orderBy) && drill.orderBy.length > 0)) {
    required.add('presentation.drilldown.columns');
  }
  if (spec.presentation?.export?.csv) required.add('export.csv');
  if (spec.presentation?.export?.pdf) required.add('export.pdf');
  if (spec.presentation?.export?.xlsx) required.add('export.xlsx');
  if (spec.presentation?.export?.fileName !== undefined) required.add('export.filename');
  if (spec.schedule) required.add('schedule');

  return [...required].sort();
};

/**
 * Os prefixos cuja ausência RECUSA o relatório. Todo o resto degrada com aviso.
 *
 * A linha é a mesma que separa as camadas: `dataset` e `measure` são a verdade do NÚMERO — somar sem
 * uma medida devolve um número diferente com o mesmo rótulo, e o leitor não tem como notar. Uma
 * dobra, um gráfico ou um balde que faltem tiram algo que se VÊ faltar.
 *
 * Esta é a regra inteira, e ela é derivada da POSIÇÃO — não uma tabela mantida à mão. Uma exceção
 * que dissesse "capacidade desconhecida sempre recusa" tornaria a degradação de `shape` código
 * morto: nenhuma dobra nova jamais chegaria a degradar, porque o token dela recusaria antes.
 */
const REFUSING_CAPABILITY_PREFIXES = ['dataset.', 'measure.'];

export const reportCapabilitySeverity = (capability: string): 'error' | 'warning' =>
  REFUSING_CAPABILITY_PREFIXES.some((prefix) => capability.startsWith(prefix)) ? 'error' : 'warning';

/** O que o relatório pede e este kernel não sabe fazer. Vazio = executável aqui. */
export const unsupportedReportCapabilities = (
  spec: ReportSpec,
  capabilities: readonly string[] = REPORT_CAPABILITIES,
): string[] => {
  const known = new Set(capabilities);
  const asked = spec.requires && spec.requires.length > 0
    ? spec.requires
    : deriveReportRequires(spec);
  return asked.filter((capability) => !known.has(capability));
};
