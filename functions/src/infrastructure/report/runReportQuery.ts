import { HttpsError } from 'firebase-functions/v2/https';
import { requirePermission } from '../handlers/shared/requirePermission';
import { exactTotalsPlan, withExactTotals } from '../../domain/schema/report/reportExactTotals';
import { keepByRelated, relatedParentIds, relatedQuery } from '../../domain/schema/report/reportRelated';
import type { ResolvedRelated } from '../../domain/schema/report/reportRelated';
import type { CallerAuth } from '../handlers/shared/requirePermission';
import { resolveMapping } from '../../domain/engine/InputMapping';
import { businessCalendarsFor } from '../../domain/services/businessCalendarScope';
import { mentionsBusinessDays } from '../../domain/schema/time/businessDays';
import type { WorkflowContext } from '../../domain/entities/WorkflowContext';
import type { SchemaContext } from '../../domain/schema/pathResolver';
import { resolveQueryTable } from '../../domain/schema/querySpec';
import type { QueryPredicate, QuerySpec } from '../../domain/schema/querySpec';
import type { ResolvedPredicate } from '../../domain/schema/predicateMatch';
import { matchesResolvedPredicates } from '../../domain/schema/predicateMatch';
import {
  REPORT_SNAPSHOT_MAX_SERIES,
  isSnapshotReport,
  reportAccessPermissions,
  reportSeriesInfo,
  reportSourceMissing,
  snapshotReportView,
  snapshotSchemaContext,
  snapshotSeriesRows,
} from '../../domain/schema/report/reportSnapshot';
import type { IReportDefinitionReader } from '../../domain/repositories/IReportDefinitionReader';
import { reportOpenPermissions } from '../../domain/schema/report/reportDoor';
import type { ReportDoorSource } from '../../domain/schema/report/reportDoor';
import type { IReportSnapshotRepository } from '../../domain/repositories/IReportSnapshotRepository';
import type { IRollupReader, RollupGroupFilter, RollupGroupRow } from '../../domain/repositories/IRollupRepository';
import type { WorkflowQueryRow } from '../../domain/repositories/IWorkflowQueryRepository';
import {
  isRollupReport,
  rollupOfReport,
  rollupReportView,
  rollupSchemaContext,
} from '../../domain/schema/report/reportRollup';
import { mergeRollupRootGroups, ROLLUP_ROOT_KEY, rollupSignature } from '../../domain/schema/rollupSpec';
import type { RollupSpec } from '../../domain/schema/rollupSpec';
import { governingVisibility, readerSeesWholeCollection, VISIBILITY_ROOT_FIELD, visibilityLookupOf } from '../../domain/schema/memberVisibility';
import type { MemberVisibilityLookup, RecordReader } from '../../domain/schema/memberVisibility';
import { rootChunks, visibleRootIds } from '../workflow/query/readerScope';
import type { VisibleRoots } from '../workflow/query/readerScope';
import { rollupSignatureHash } from '../../domain/services/rollupLedger';
import { aggregateReportRows, drillReportRows } from '../../domain/schema/report/aggregateRows';
import type { ReportDrillResult, ReportDrillTarget } from '../../domain/schema/report/aggregateRows';
import { buildReportTree, REPORT_TREE_MAX_NODES, reportTreeDimension, reportTreeSource } from '../../domain/schema/report/reportTree';
import type { ReportTree } from '../../domain/schema/report/reportTree';
import { filterReportRows, filterRowsByExpression } from '../../domain/schema/report/reportRowFilter';
import { materializeReportDimensions } from '../../domain/schema/report/reportComputedDimension';
import type { ReportResult } from '../../domain/schema/report/reportResult';
import {
  buildReportQuery,
  isAggregateMeasure,
  reportDrillEnabled,
} from '../../domain/schema/report/reportSpec';
import type { ReportPrompt, ReportSpec } from '../../domain/schema/report/reportSpec';
import { withContainerAnswers } from '../../domain/schema/report/reportPromptContainer';
import { promptOpensStart, resolveMeasurePromptOperands } from '../../domain/schema/report/reportPromptOperand';
import {
  isReportPeriod,
  REPORT_PROMPT_PERIOD_CONTROL,
  reportPeriodRange,
} from '../../domain/schema/report/reportPeriod';
import { dayInTimeZone } from '../../domain/schema/i18n/timeZone';
import { hasBlockingReportIssue, validateReportSpec } from '../../domain/schema/report/validateReportSpec';
import type { ReportSpecIssue } from '../../domain/schema/report/validateReportSpec';
import { runWorkflowQuery } from '../workflow/query/runWorkflowQuery';
import { pushableList } from '../workflow/query/equalityPushdown';
import type { WorkflowQueryDeps, WorkflowQueryResult } from '../workflow/query/runWorkflowQuery';
import {
  REPORT_MAX_COLUMNS,
  REPORT_MAX_GROUPS,
  REPORT_MAX_RECORDS,
  REPORT_MAX_SCAN,
  REPORT_ROLLUP_MAX_GROUPS,
  REPORT_ROLLUP_PAGE,
} from './reportLimits';

export type ReportOutcome =
  /** `container`: o container de trabalho que de fato estreitou a leitura (#107); ausente, nenhum. */
  | { ok: true; value: ReportResult; issues: ReportSpecIssue[]; drill?: ReportDrillResult; container?: string }
  /** `error` é uma REFERÊNCIA de mensagem; `errorParams` traz o que a frase interpola. */
  | { ok: false; error: string; errorParams?: Record<string, string>; issues?: ReportSpecIssue[] };

/** O que identifica um relatório SALVO — o que a porta precisa além do spec. */
export type StoredReportIdentity = Omit<ReportDoorSource, 'spec'>;

/**
 * Cobra, no SERVIDOR, tudo o que ver o relatório exige (`reportRequiredPermissions`): a permissão
 * PRÓPRIA dele, quando declarada, e a leitura de cada coleção que ele toca.
 *
 * Um agregado sobre linhas que o leitor não pode ver é exatamente como um relatório vaza dado: a
 * contagem de salários acima de X não mostra nenhum salário e revela todos.
 *
 * E não é só a coleção-fonte. Agrupar por `cliente.cidade` LÊ a coleção de clientes — o executor de
 * workflow não cobra isso porque ele roda como ator de automação, enquanto o relatório roda como o
 * USUÁRIO. Sem esta checagem, um campo de Clientes sai num relatório para quem não pode abrir
 * Clientes; e a lista é DERIVADA do plano de hidratação, não declarada, para que uma extensão não
 * consiga esconder um hop declarando de menos.
 *
 * Devolve o conjunto CONCEDIDO, como `requirePermission` faz, porque quem acaba de autorizar precisa
 * dele em seguida: é o conjunto que o `hasPermission` de um filtro por expressão consulta, e uma
 * segunda leitura do mesmo documento de membro seria só desperdício. Vazio quando não havia coleção
 * a cobrar — e aí o spec já não resolve a tabela, e a execução o recusa antes de agregar qualquer coisa.
 */
export const requireReportAccess = async (
  spec: ReportSpec,
  ctx: SchemaContext,
  tenantId: string,
  caller: CallerAuth,
  reports?: IReportDefinitionReader,
  stored?: StoredReportIdentity,
): Promise<string[]> => {
  // A série cobra as permissões do relatório de ORIGEM. Sem como lê-lo, recusa: falha fechada.
  const source = isSnapshotReport(spec) && reports ? (await reports.find(tenantId, spec.dataset.table))?.spec : undefined;
  // O relatório SALVO pode ser uma porta (#33); o spec cru da autoria nunca é — ninguém o avalizou.
  const required = stored ? reportOpenPermissions({ ...stored, spec }, ctx, source) : reportAccessPermissions(spec, ctx, source);
  if (required === null) {
    const missing = reportSourceMissing(spec);
    throw new HttpsError('permission-denied', missing.error, { messageParams: missing.errorParams });
  }
  let granted: string[] = [];
  for (const permission of required) {
    granted = await requirePermission(tenantId, caller, permission);
  }
  return granted;
};

const resolvedFilters = (
  predicates: QueryPredicate[],
  context: WorkflowContext,
): ResolvedPredicate[] => predicates.map((predicate) => ({
  path: predicate.path,
  op: predicate.op,
  value: predicate.value ? resolveMapping(predicate.value, context) : undefined,
}));

/**
 * O filtro FOI respondido.
 *
 * Nenhum escolhido num filtro de vários é o mesmo que não perguntar: uma lista vazia viraria um
 * predicado que nada atende, e o relatório voltaria vazio por causa do filtro que ninguém preencheu.
 */
const answered = (value: unknown): boolean => {
  if (value === undefined || value === null || value === '') return false;
  return !Array.isArray(value) || value.length > 0;
};

/**
 * A resposta EFETIVA de um filtro: a que o leitor deu, ou o `default` quando ele não mandou a chave.
 *
 * Chave ausente e chave vazia são perguntas diferentes, e é essa diferença que deixa o leitor limpar
 * o padrão: quem apagou "este mês" mandou o filtro vazio — sem restrição —, e o padrão não volta por
 * cima dele. Quem não mandou nada (o MCP, um widget, a primeira abertura) recebe o recorte que o
 * autor escolheu.
 */
const promptAnswer = (
  prompt: ReportPrompt,
  values: Record<string, unknown>,
  context: WorkflowContext,
): unknown => {
  if (Object.prototype.hasOwnProperty.call(values, prompt.key)) return values[prompt.key];
  return prompt.default ? resolveMapping(prompt.default, context) : undefined;
};

/**
 * Os predicados que o LEITOR preencheu, na forma que o resto do caminho já entende.
 *
 * Entram como `Literal` de propósito: assim eles passam pelo MESMO `resolveMapping` do filtro fixo,
 * e não existe um segundo jeito de um valor chegar a uma consulta.
 *
 * O filtro de PERÍODO vira dois predicados sobre DIAS (`gte` o primeiro, `lt` o dia seguinte ao
 * último), contados a partir de hoje no fuso do escritório. Dias, e não instantes, porque é como o
 * comparador entende uma data sem hora: o dia inteiro, e não a meia-noite dele.
 */
const promptPredicates = (
  spec: ReportSpec,
  values: Record<string, unknown>,
  context: WorkflowContext,
): QueryPredicate[] => {
  const today = dayInTimeZone(context.services.now(), context.services.timeZone ?? '');
  return (spec.presentation?.prompts ?? []).flatMap((prompt): QueryPredicate[] => {
    const value = promptAnswer(prompt, values, context);
    if (!answered(value)) return [];

    if (prompt.control === REPORT_PROMPT_PERIOD_CONTROL) {
      // `invalidPeriodPrompt` já recusou o que não é período; sem intervalo aqui, só um dia ilegível.
      const range = isReportPeriod(value) ? reportPeriodRange(value, today) : null;
      if (!range) return [];
      const until: QueryPredicate = { path: prompt.path, op: 'lt', value: { kind: 'Literal', value: range.until } };
      // O início aberto (#126): as linhas de antes entram, e cada medida escolhe a sua parte.
      if (promptOpensStart(prompt)) return [until];
      return [{ path: prompt.path, op: 'gte', value: { kind: 'Literal', value: range.from } }, until];
    }

    return [{ path: prompt.path, op: prompt.op, value: { kind: 'Literal', value: promptOperand(prompt, value) } }];
  });
};

/**
 * A resposta na forma que o operador do filtro espera: "está entre" pergunta por uma LISTA, e um valor
 * só é a lista de um.
 *
 * Quem responde um filtro nem sempre manda lista: o passo `run-report` pede cada filtro num campo de
 * texto, o MCP repassa o que o agente escreveu, e a tela cai num texto livre quando o caminho não
 * descreve campo nenhum. O `in` com um texto solto não achava nada — nem com o id certo —, e o
 * relatório voltava vazio, indistinguível de "ninguém atende". É regra do FILTRO DO LEITOR, e não do
 * `in`: o `where` declarado é escrito por um autor, com a forma que ele escolheu, e não muda aqui.
 */
const promptOperand = (prompt: ReportPrompt, value: unknown): unknown =>
  prompt.op === 'in' && !Array.isArray(value) ? [value] : value;

/**
 * Os filtros OBRIGATÓRIOS que ficaram sem resposta — nem a do leitor, nem o padrão.
 *
 * É recusa, e não aviso, porque é a razão de o autor ter marcado o filtro: o relatório sem ele é
 * outra pergunta (o ano todo em vez do mês, todos os clientes em vez de um), e respondê-la com o
 * título da primeira é um número plausível e errado.
 */
const missingRequiredPrompts = (
  spec: ReportSpec,
  values: Record<string, unknown>,
  context: WorkflowContext,
): string[] =>
  (spec.presentation?.prompts ?? [])
    .filter((prompt) => prompt.required === true && !answered(promptAnswer(prompt, values, context)))
    .map((prompt) => prompt.key);

/**
 * O primeiro filtro de PERÍODO respondido com algo que não é período.
 *
 * Recusa, e não ignora: o filtro ignorado tirava o recorte, e o relatório voltava com TODAS as linhas
 * — um erro de digitação no MCP, no `run-report` ou numa barra de painel se lia como "o ano inteiro
 * vendeu isto", sem nada na tela dizendo que o período não tinha valido (#4). É também o que faz um
 * kernel recusar pelo nome o período que só um kernel mais novo conhece.
 */
const invalidPeriodPrompt = (
  spec: ReportSpec,
  values: Record<string, unknown>,
  context: WorkflowContext,
): { key: string; value: string } | null => {
  for (const prompt of spec.presentation?.prompts ?? []) {
    if (prompt.control !== REPORT_PROMPT_PERIOD_CONTROL) continue;
    const value = promptAnswer(prompt, values, context);
    if (answered(value) && !isReportPeriod(value)) {
      return { key: prompt.key, value: typeof value === 'string' ? value : JSON.stringify(value) };
    }
  }
  return null;
};

export interface RunReportInput {
  spec: ReportSpec;
  context: WorkflowContext;
  deps: WorkflowQueryDeps;
  prompts?: Record<string, unknown>;
  /**
   * O recorte que o leitor clicou. Passa pelo MESMO caminho do número — mesma varredura, mesmos
   * filtros, mesma visibilidade por registro —, e é por isso que o detalhe nunca mostra um registro que
   * o total não contou.
   */
  drill?: ReportDrillTarget;
  /** De onde vem a série de um relatório de instantâneos. Sem isto, o relatório da série é recusado. */
  series?: ReportSeriesDeps;
  /** De onde vêm os grupos de um relatório de rollup. Sem isto, ele é recusado. */
  rollups?: IRollupReader;
  /** O container de trabalho escolhido por quem roda (#107). */
  workingContainer?: WorkingContainerChoice;
}

/**
 * O container que a PESSOA escolheu na barra do topo (#107). É ESCOLHA, não teto — o teto é do acesso
 * de agente e vem no próprio leitor —, e por isso ele estreita só onde pode: na coleção que o container
 * governa, e nunca a ponto de trocar um número que existia por uma recusa.
 */
export interface WorkingContainerChoice {
  id: string;
  /** O leitor estreitado a ele, já conferido por quem chama — o da porta inclusive. */
  reader: RecordReader;
}

export interface ReportSeriesDeps {
  reports: IReportDefinitionReader;
  snapshots: IReportSnapshotRepository;
}

/**
 * Executa o relatório: valida, busca as linhas e agrega.
 *
 * A agregação em si é FUNÇÃO PURA e mora no domínio compartilhado — é o que faz a pré-visualização
 * da autoria devolver exatamente o número que isto devolve, sem uma segunda implementação, e o que
 * deixa um executor paginado de amanhã reusá-la sem mudar a forma da resposta.
 */
export const runReportQuery = async ({
  spec: requested,
  context: callerContext,
  deps,
  prompts,
  drill,
  series: seriesDeps,
  rollups: rollupReader,
  workingContainer,
}: RunReportInput): Promise<ReportOutcome> => {
  const tenantId = callerContext.execution.tenantId;
  const baseSchema = await deps.screenProvider.getSchemaContext(tenantId);

  /*
   * A SÉRIE de instantâneos: a partir daqui ela é um relatório de coleção — a coleção sintética das fotos
   * do relatório de origem —, e tudo o que segue (validação, filtros, dimensões calculadas, agregação) é o
   * caminho de sempre. Só a leitura muda: as fotos vêm do repositório, e os filtros são aplicados em memória.
   */
  let spec = requested;
  let schema = baseSchema;
  let snapshots: Awaited<ReturnType<IReportSnapshotRepository['series']>> | null = null;
  if (isSnapshotReport(requested)) {
    if (!seriesDeps) return { ok: false, error: '@core.reports/snapshot.unavailable' };
    const source = await seriesDeps.reports.find(tenantId, requested.dataset.table);
    if (!source) {
      return { ok: false, error: '@core.reports/snapshot.source-missing', errorParams: { report: requested.dataset.table } };
    }
    if (isSnapshotReport(source.spec)) return { ok: false, error: '@core.reports/snapshot.of-series' };
    schema = snapshotSchemaContext(baseSchema, requested.dataset.table, source.spec, source.title);
    spec = snapshotReportView(requested);
    snapshots = await seriesDeps.snapshots.series(tenantId, source.key, REPORT_SNAPSHOT_MAX_SERIES);
  }

  /*
   * O ROLLUP (#62): os grupos que o kernel mantém, vistos como uma coleção sintética. O grupo foi somado
   * sobre todos os registros DELE, e por isso o leitor que não vê a coleção inteira — restrito pela
   * visibilidade por registro, ou um agente com teto de containers — só lê quando cada grupo pertence a uma
   * raiz só: o rollup separado por raiz de uma tela que herda (#103). Ali ele recebe os grupos das raízes que
   * vê, inteiros. Fora disso é RECUSADO: não há como tirar da soma o que a regra lhe esconde, e entregar a
   * soma inteira contaria o sigilo dele.
   */
  /*
   * O container de trabalho (#107) estreita só a coleção que ele GOVERNA — a de container, ou a que herda
   * dela. Fora dela o leitor estreitado mudaria a resposta sem dizer, apagando o rótulo da referência a
   * outro container numa coleção cujas linhas seguem todas na conta. A série é de fotos tiradas sem
   * leitor, e não se recorta.
   */
  const lookup = visibilityLookupOf(baseSchema);
  const datasetCollection = resolveQueryTable(requested.dataset.table, baseSchema)?.physicalCollection ?? requested.dataset.table;
  const choice = !snapshots && workingContainer
    && governingVisibility(lookup, datasetCollection)?.spec.container === true
    ? workingContainer
    : null;
  let reader = choice?.reader ?? callerContext.reader;

  let rollupRead: RollupRead | null = null;
  if (isRollupReport(requested)) {
    if (!rollupReader) return { ok: false, error: '@core.reports/rollup.unavailable' };
    const collection = requested.dataset.table;
    const rollup = rollupOfReport(requested, baseSchema);
    if (!rollup) {
      return { ok: false, error: '@core.reports/rollup.missing', errorParams: { collection, rollup: requested.dataset.rollup ?? '' } };
    }
    // O rollup que não se separa por raiz não tem como tirar da soma os outros containers. A escolha não é
    // teto: ele roda como rodaria sem ela, e a resposta não diz que estreitou — recusar trocaria um número
    // que a pessoa tinha por um erro.
    if (choice && (rollup.byRoot !== true || !governingVisibility(lookup, collection)?.root)) reader = callerContext.reader;
    let roots: VisibleRoots | null = null;
    if (!readerSeesWholeCollection(lookup, collection, reader)) {
      const governing = governingVisibility(lookup, collection);
      if (!rollup.byRoot || !governing?.root || !reader) {
        return { ok: false, error: '@core.reports/rollup.restricted', errorParams: { collection } };
      }
      roots = await visibleRootIds(deps.queryRepository, tenantId, governing, reader, REPORT_MAX_SCAN);
    }
    schema = rollupSchemaContext(baseSchema, collection, rollup);
    spec = rollupReportView(requested);
    rollupRead = { collection, rollup, roots };
  }
  const narrowedTo = choice && reader === choice.reader ? choice.id : null;
  /*
   * O evento do relatório é o PEDIDO, em toda porta. A callable sempre o montou assim, e um `Event` num filtro
   * lia a resposta na tela; no passo `run-report` e no agente o contexto é outro, e o mesmo filtro lia o
   * evento que disparou a automação — o mesmo rótulo com outro número (#126). O jeito declarado de ler a
   * resposta é o operando `Prompt`; isto só faz o `Event` dizer a mesma coisa nas três.
   */
  const context: WorkflowContext = {
    ...callerContext,
    reader,
    event: { ...callerContext.event, name: 'report.run', payload: prompts ?? {} },
  };

  const issues = validateReportSpec(spec, { schema, scanCeiling: REPORT_MAX_SCAN });
  if (hasBlockingReportIssue(issues)) {
    return {
      ok: false,
      error: '@core.reports/spec.invalid',
      errorParams: { detail: issues.map((issue) => `${issue.field}: ${issue.error}`).join('; ') },
      issues,
    };
  }

  // O container escolhido responde o filtro que o autor ligou a ele (#120) — o ESCOLHIDO, e não só o que
  // estreitou: o filtro que aponta a tela de container pergunta pelo container mesmo numa coleção que ele
  // não governa. Antes da conferência do obrigatório, que passa a vê-lo respondido.
  const answers = withContainerAnswers(spec, prompts ?? {}, workingContainer?.id, schema);

  const missing = missingRequiredPrompts(spec, answers, context);
  if (missing.length > 0) {
    return {
      ok: false,
      error: '@core.reports/prompt.required.missing',
      errorParams: { keys: missing.join(', ') },
      issues,
    };
  }

  const invalidPeriod = invalidPeriodPrompt(spec, answers, context);
  if (invalidPeriod) {
    return { ok: false, error: '@core.reports/prompt.period.unknown', errorParams: invalidPeriod, issues };
  }

  const base = buildReportQuery(spec, REPORT_MAX_SCAN);
  const query: QuerySpec = {
    ...base,
    where: [...base.where, ...promptPredicates(spec, answers, context)],
  };

  // Os dois tetos são o MESMO número: quem corta o resultado é a agregação, não a consulta. Cortar
  // antes de agregar somaria as primeiras cem linhas e chamaria isso de total.
  let filling = false;
  let outcome: { ok: true; value: WorkflowQueryResult } | { ok: false; error: string; errorParams?: Record<string, string> };
  if (snapshots) {
    outcome = seriesScan(snapshots, query, context);
  } else if (rollupRead && rollupReader) {
    const scanned = await rollupScan(rollupReader, tenantId, rollupRead, query, context);
    filling = scanned.filling;
    outcome = scanned;
  } else {
    outcome = await runWorkflowQuery(query, context, deps, {
      maxScan: REPORT_MAX_SCAN,
      maxResults: REPORT_MAX_SCAN,
    });
  }
  if (!outcome.ok) return { ok: false, error: outcome.error, errorParams: outcome.errorParams, issues };
  if (filling) {
    issues.push({ field: 'dataset.rollup', error: '@core.reports/rollup.filling', severity: 'warning' });
  }
  if (snapshots && reportSeriesInfo(snapshots).definitionChanged) {
    issues.push({ field: 'dataset.table', error: '@core.reports/snapshot.definition-changed', severity: 'warning' });
  }

  /*
   * O filtro por EXPRESSÃO, aplicado entre a varredura e a agregação.
   *
   * Aqui e não dentro do agregador porque ele pode RECUSAR: uma expressão que estoura não vira linha
   * descartada, e o agregador devolve um resultado, nunca um resultado-ou-recusa. O que ele recebe
   * continua sendo o `scanned` da varredura, que é o que responde pela incompletude — o filtro
   * restringe o que entra na conta, não muda quantos documentos foram lidos.
   */
  const now = context.services.now();
  const rowContext = {
    spec,
    entity: resolveQueryTable(spec.dataset.table, schema)?.physicalCollection,
    permissions: context.actor?.permissions,
    now,
    timeZone: context.services.timeZone,
    businessCalendars: await businessCalendarsFor(
      context.services,
      context.execution.tenantId,
      mentionsBusinessDays(JSON.stringify([
        spec.dataset.includeWhen ?? '',
        ...(spec.dataset.dimensions ?? []).map((dimension) => dimension.expression ?? ''),
      ])),
    ),
  };
  const kept = filterReportRows({ ...rowContext, rows: outcome.value.results });
  if (!kept.ok) {
    return { ok: false, error: kept.error, errorParams: kept.errorParams, issues };
  }

  /*
   * Com ou SEM relacionados (`dataset.related`): uma leitura por entrada, com o filtro fixo dela no banco
   * e a expressão em memória — sobre o RELACIONADO, como o leitor o vê (a mesma visibilidade por
   * registro). O relacionado que a varredura não alcançou deixa o resultado PARCIAL: num "sem pedido",
   * um pedido não lido é um cliente contado a mais, e isso precisa estar dito na tela.
   */
  const resolvedRelated: ResolvedRelated[] = [];
  let relatedComplete = true;
  for (const related of spec.dataset.related ?? []) {
    const read = await runWorkflowQuery(relatedQuery(related, REPORT_MAX_SCAN), context, deps, {
      maxScan: REPORT_MAX_SCAN,
      maxResults: REPORT_MAX_SCAN,
    });
    if (!read.ok) return { ok: false, error: read.error, errorParams: read.errorParams, issues };
    const matching = filterRowsByExpression(related.includeWhen, {
      ...rowContext,
      entity: resolveQueryTable(related.table, schema)?.physicalCollection,
      rows: read.value.results,
    });
    if (!matching.ok) return { ok: false, error: matching.error, errorParams: matching.errorParams, issues };
    relatedComplete = relatedComplete && read.value.complete;
    resolvedRelated.push({ mode: related.mode, ids: relatedParentIds(matching.rows, related.via) });
  }

  // As dimensões calculadas, uma vez por linha e depois do filtro — o que ele descartou não é calculado.
  const filtered = materializeReportDimensions({ ...rowContext, rows: keepByRelated(kept.rows, resolvedRelated) });
  if (!filtered.ok) {
    return { ok: false, error: filtered.error, errorParams: filtered.errorParams, issues };
  }

  // A resposta de um filtro do leitor num filtro de medida (#126) é a EFETIVA — a mesma que recortou a leitura.
  const measureFilters: Record<string, ResolvedPredicate[]> = {};
  const today = dayInTimeZone(now, context.services.timeZone ?? '');
  for (const measure of spec.dataset.measures ?? []) {
    if (isAggregateMeasure(measure) && measure.filter && measure.filter.length > 0) {
      const withAnswers = resolveMeasurePromptOperands(
        measure.filter,
        spec.presentation?.prompts ?? [],
        (prompt) => promptAnswer(prompt, answers, context),
        today,
      );
      if (!withAnswers.ok) {
        return { ok: false, error: '@core.reports/prompt.required.missing', errorParams: { keys: withAnswers.key }, issues };
      }
      measureFilters[measure.key] = resolvedFilters(withAnswers.predicates, context);
    }
  }

  // O relatório que desligou o detalhamento não o serve por outra porta: a tela esconde o gesto, e a
  // callable recusa o pedido feito à mão.
  if (drill && !reportDrillEnabled(spec)) {
    return { ok: false, error: '@core.reports/drill.disabled', issues };
  }

  const trees = await readReportTrees(spec, schema, lookup, reader, tenantId, deps);
  if (!trees.ok) return { ok: false, error: trees.error, errorParams: trees.errorParams, issues };

  const aggregated = aggregateReportRows({
    spec,
    rows: filtered.rows,
    measureFilters,
    trees: trees.trees,
    scanned: outcome.value.scanned,
    complete: outcome.value.complete && relatedComplete,
    limits: {
      maxGroups: REPORT_MAX_GROUPS,
      maxColumns: REPORT_MAX_COLUMNS,
      maxRecords: REPORT_MAX_RECORDS,
    },
    now,
  });

  return {
    ok: true,
    issues,
    ...(narrowedTo !== null ? { container: narrowedTo } : {}),
    ...(drill
      ? {
          drill: drillReportRows({
            spec,
            rows: filtered.rows,
            target: drill,
            measureFilters,
            trees: trees.trees,
            maxRecords: REPORT_MAX_RECORDS,
          }),
        }
      : {}),
    value: snapshots
      ? { ...aggregated, series: reportSeriesInfo(snapshots) }
      : await withTotalsFromDatabase(aggregated, spec, schema, outcome.value, tenantId, deps),
  };
};

/** O id que uma referência grava: o texto, ou o objeto com `id`. */
const referenceId = (value: unknown): string | null => {
  if (typeof value === 'string' && value !== '') return value;
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') return (value as { id: string }).id;
  return null;
};

type TreeRead = { ok: true; trees: Record<string, ReportTree> } | { ok: false; error: string; errorParams: Record<string, string> };

/** O nó como a árvore o lê: só o pai e o título. */
interface TreeNodeRow {
  id: string;
  parent: string | null;
  title: string;
}

/**
 * Os nós das raízes que o leitor vê (#138), lote a lote pelo `visibilityRoot`, até o teto — que conta os nós
 * DESSAS raízes, e não os da coleção inteira. `null` = passou do teto.
 */
const readTreeNodesOfRoots = async (
  deps: WorkflowQueryDeps,
  tenantId: string,
  collection: string,
  roots: readonly string[],
  fields: string[],
): Promise<WorkflowQueryRow[] | null> => {
  const rows: WorkflowQueryRow[] = [];
  for (const chunk of rootChunks(roots)) {
    const room = REPORT_TREE_MAX_NODES - rows.length;
    const page = await deps.queryRepository.queryByEquality(
      tenantId, collection, [{ path: VISIBILITY_ROOT_FIELD, value: chunk, op: 'in' }], room + 1, undefined, fields,
    );
    rows.push(...page);
    if (rows.length > REPORT_TREE_MAX_NODES) return null;
  }
  return rows;
};

/**
 * O primeiro nó lido cujo pai EXISTE e ficou de fora da leitura — ou `null`. O pai que não existe mais (apagado)
 * não conta: o nó dele vira topo, como na leitura inteira.
 *
 * A regra de mesma raiz (#105) só confere o campo que a gravação toca: mudar a conta-mãe de empresa, ou um dado
 * anterior a ela, deixa uma árvore atravessando raízes. Sem esta conferência, o ramo sairia de baixo do
 * ancestral em silêncio — exatamente o que a recusa da leitura parcial existia para impedir.
 */
const nodeWithOutsideParent = async (
  deps: WorkflowQueryDeps,
  tenantId: string,
  collection: string,
  nodes: readonly TreeNodeRow[],
): Promise<TreeNodeRow | null> => {
  const read = new Set(nodes.map((node) => node.id));
  const outside = nodes.filter((node) => node.parent !== null && !read.has(node.parent));
  if (outside.length === 0) return null;
  const found = await deps.fetcher.fetchByIds(tenantId, collection, [...new Set(outside.map((node) => node.parent as string))]);
  return outside.find((node) => found.get(node.parent as string)) ?? null;
};

/**
 * A árvore da dimensão (#127), lida a cada execução: só o pai e o título de cada nó, até o teto. É o que faz
 * mover um nó valer na próxima execução sem regravar registro nenhum.
 *
 * Quem vê a tela dos nós inteira lê a árvore inteira. Quem vê só parte dela lê a árvore das RAÍZES que vê,
 * quando a tela herda de uma raiz (#138) — ali a árvore mora dentro de uma raiz, e o pai que mesmo assim
 * ficou de fora recusa a execução. Fora disso, o leitor parcial é RECUSADO: um ancestral escondido cortaria a
 * cadeia, e a subárvore dele somaria no nó de cima com o rótulo de outro.
 */
const readReportTrees = async (
  spec: ReportSpec,
  schema: SchemaContext,
  lookup: MemberVisibilityLookup,
  reader: RecordReader | null | undefined,
  tenantId: string,
  deps: WorkflowQueryDeps,
): Promise<TreeRead> => {
  const dimension = reportTreeDimension(spec);
  const root = dimension ? resolveQueryTable(spec.dataset.table, schema)?.root : undefined;
  const source = dimension && root ? reportTreeSource(schema, root, dimension) : null;
  if (!dimension || !source) return { ok: true, trees: {} };
  const fields = [source.parentField, ...(source.titleField ? [source.titleField] : [])];
  const tooLarge: TreeRead = { ok: false, error: '@core.reports/tree.too-large', errorParams: { key: dimension.key, max: String(REPORT_TREE_MAX_NODES) } };

  let rows: WorkflowQueryRow[];
  let partial = false;
  if (readerSeesWholeCollection(lookup, source.collection, reader)) {
    rows = await deps.queryRepository.queryByEquality(tenantId, source.collection, [], REPORT_TREE_MAX_NODES + 1, undefined, fields);
    if (rows.length > REPORT_TREE_MAX_NODES) return tooLarge;
  } else {
    const governing = governingVisibility(lookup, source.collection);
    if (!governing?.root || !reader) {
      return { ok: false, error: '@core.reports/tree.restricted', errorParams: { collection: source.collection } };
    }
    const roots = await visibleRootIds(deps.queryRepository, tenantId, governing, reader, REPORT_MAX_SCAN);
    const read = await readTreeNodesOfRoots(deps, tenantId, source.collection, roots.ids, fields);
    if (read === null) return tooLarge;
    rows = read;
    partial = true;
  }

  const nodes: TreeNodeRow[] = rows.map((row) => {
    const title = source.titleField ? row.data[source.titleField] : undefined;
    return { id: row.id, parent: referenceId(row.data[source.parentField]), title: typeof title === 'string' ? title : '' };
  });
  if (partial) {
    const stray = await nodeWithOutsideParent(deps, tenantId, source.collection, nodes);
    if (stray) {
      return {
        ok: false,
        error: '@core.reports/tree.parent-outside',
        errorParams: { collection: source.collection, node: stray.title || stray.id },
      };
    }
  }
  const built = buildReportTree(nodes);
  if (!built.ok) return { ok: false, error: '@core.reports/tree.cycle', errorParams: { key: dimension.key, node: built.cycle } };
  return { ok: true, trees: { [dimension.key]: built.tree } };
};

/**
 * A "varredura" da série: as linhas de cada foto, com os filtros fixos e os do leitor aplicados em memória —
 * a série inteira já é pequena (`REPORT_SNAPSHOT_MAX_SERIES` fotos de no máximo
 * `REPORT_SNAPSHOT_MAX_GROUPS` grupos). Completa quando não ficou foto mais antiga para trás.
 */
const isGroupKeyValue = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean';

/**
 * O filtro de uma chave do grupo que o banco responde: o valor solto no `eq`; a lista — a resposta do
 * seletor de registro — como igualdade quando tem um, e como `in` quando tem vários (#86), um `in` por
 * consulta pelo mesmo teto de disjunções da leitura de registros.
 */
const groupKeyFilter = (filter: ResolvedPredicate, inTaken: boolean): RollupGroupFilter | null => {
  if (filter.op !== 'eq' && filter.op !== 'in') return null;
  if (!Array.isArray(filter.value)) {
    return filter.op === 'eq' && isGroupKeyValue(filter.value) ? { path: filter.path, value: filter.value } : null;
  }
  const list = pushableList(filter.value);
  if (list === null) return null;
  if (list.length === 1) return { path: filter.path, value: list[0] };
  return inTaken ? null : { path: filter.path, value: list, op: 'in' };
};

/**
 * Os grupos do rollup como linhas. A igualdade sobre uma chave do grupo desce ao banco (`keys.<campo>`);
 * todo filtro é aplicado de novo em memória, como na série — o que desceu só poupa leitura.
 *
 * É COMPLETO só quando o preenchimento já passou por esta declaração: antes disso, os grupos dos registros
 * que já existiam ainda estão sendo contados, e o número sairia menor com o mesmo rótulo.
 */
interface RollupRead {
  collection: string;
  rollup: RollupSpec;
  /** As raízes que o leitor vê (#103); `null` = ele lê a coleção inteira. */
  roots: VisibleRoots | null;
}

const rollupScan = async (
  reader: IRollupReader,
  tenantId: string,
  read: RollupRead,
  query: QuerySpec,
  context: WorkflowContext,
): Promise<{ ok: true; value: WorkflowQueryResult; filling: boolean }> => {
  const filters = resolvedFilters(query.where ?? [], context);
  const groupKeys = new Set(read.rollup.groupBy);
  const pushdown: RollupGroupFilter[] = [];
  // O lote de raízes é o `in` da consulta: a lista que o leitor respondeu fica para a memória.
  const inTaken = (): boolean => read.roots !== null || pushdown.some((one) => one.op === 'in');
  for (const filter of filters) {
    const down = groupKeys.has(filter.path) ? groupKeyFilter(filter, inTaken()) : null;
    if (down) pushdown.push(down);
  }
  const readPage = (extra: RollupGroupFilter[], afterId: string | null, limit: number) => reader.readGroups(tenantId, {
    collection: read.collection,
    rollup: read.rollup.name,
    signatureHash: rollupSignatureHash(read.rollup),
    filters: [...pushdown, ...extra],
    limit,
    afterId,
  });
  // As chaves vencem uma medida de mesmo nome: é a chave que a tela sintética descreve.
  const toRow = (group: RollupGroupRow): Record<string, unknown> => ({ ...group.values, ...group.keys, id: group.id });

  /*
   * Página a página (#126), e cada página DOBRADA antes da próxima: o filtro que não desceu ao banco descarta
   * ali o que não entra, e o rollup separado por raiz junta ali as raízes de cada grupo. Só o que vai para a
   * conta fica em memória, e o teto conta os documentos LIDOS — é o custo, e é ele que o leitor paga.
   *
   * O separado por raiz filtra DEPOIS de juntar: um filtro sobre uma medida pergunta pela soma das raízes,
   * não pela parcela de uma.
   */
  const byRoot = read.rollup.byRoot === true;
  const results: Record<string, unknown>[] = [];
  let merged: RollupGroupRow[] = [];
  let scanned = 0;
  let capped = false;
  // Uma leitura por lote de raízes, e nenhuma quando o leitor não vê raiz alguma: o grupo de uma raiz que ele
  // não vê não chega a ser lido — a resposta a um prompt com ela é vazia, não um erro que a revele.
  const batches: RollupGroupFilter[][] = read.roots === null
    ? [[]]
    : rootChunks(read.roots.ids).map((chunk) => [{ path: ROLLUP_ROOT_KEY, value: chunk, op: 'in' as const }]);
  for (const extra of batches) {
    let afterId: string | null = null;
    while (!capped) {
      const room = REPORT_ROLLUP_MAX_GROUPS - scanned;
      // Um a mais que o que cabe: é o que diz se o teto cortou, sem uma leitura só para perguntar.
      const limit = Math.min(REPORT_ROLLUP_PAGE, room + 1);
      const page = await readPage(extra, afterId, limit);
      const taken = page.slice(0, room);
      capped = page.length > room;
      scanned += taken.length;
      if (byRoot) {
        merged = mergeRollupRootGroups(read.rollup, [...merged, ...taken]);
      } else {
        for (const group of taken) {
          const row = toRow(group);
          if (matchesResolvedPredicates(row, filters)) results.push(row);
        }
      }
      if (page.length < limit) break;
      afterId = page[page.length - 1].id;
    }
    if (capped) break;
  }
  if (byRoot) {
    for (const group of merged) {
      const row = toRow(group);
      if (matchesResolvedPredicates(row, filters)) results.push(row);
    }
  }
  const state = await reader.readJobState(tenantId, read.collection);
  capped = capped || (read.roots !== null && !read.roots.complete);
  const filling = state?.reconciled[read.rollup.name] !== rollupSignature(read.rollup);
  const complete = !capped && !filling;
  return {
    ok: true,
    filling,
    value: { count: results.length, results, first: results[0] ?? null, scanned: byRoot ? merged.length : scanned, complete, hasMore: capped, cursor: null },
  };
};

const seriesScan = (
  snapshots: Parameters<typeof snapshotSeriesRows>[0],
  query: QuerySpec,
  context: WorkflowContext,
): { ok: true; value: WorkflowQueryResult } => {
  const rows = snapshotSeriesRows(snapshots);
  const filters = resolvedFilters(query.where ?? [], context);
  const results = rows.filter((row) => matchesResolvedPredicates(row, filters));
  const complete = snapshots.length < REPORT_SNAPSHOT_MAX_SERIES;
  return {
    ok: true,
    value: { count: results.length, results, first: results[0] ?? null, scanned: rows.length, complete, hasMore: !complete, cursor: null },
  };
};

/**
 * O total pedido ao BANCO quando a varredura não alcançou tudo — e só então. O relatório que cabe no teto
 * continua exatamente como sempre foi; o que hoje sai marcado como parcial ganha o total de todos os
 * registros (`totalsExact`), com os grupos ainda da varredura.
 *
 * Só quando o banco responde com o MESMO número e SEM ÍNDICE: os filtros desceram todos (`pushdown`), o
 * relatório não pede nada que só a memória faz, e a soma ou a média só sem filtro (`exactTotalsPlan`, #84).
 * Uma agregação que ainda assim falha deixa o total parcial de antes — pior seria trocar um parcial dito
 * por um erro —, mas vai para o log: calada, ela escondeu por meses que a soma filtrada nunca chegava.
 */
const withTotalsFromDatabase = async (
  result: ReportResult,
  spec: ReportSpec,
  schema: SchemaContext,
  scan: WorkflowQueryResult,
  tenantId: string,
  deps: WorkflowQueryDeps,
): Promise<ReportResult> => {
  if (result.complete || !result.totals || !scan.pushdown || !deps.queryRepository.aggregateByEquality) return result;
  const plan = exactTotalsPlan(spec, schema, { filtered: scan.pushdown.filters.length > 0 });
  if (!plan) return result;
  try {
    const exact = await deps.queryRepository.aggregateByEquality(tenantId, scan.pushdown.collection, scan.pushdown.filters, plan);
    return withExactTotals(result, spec, exact);
  } catch (error) {
    console.warn(`[report] Total pelo banco recusado em ${tenantId}/${scan.pushdown.collection}: ${String(error)}`);
    return result;
  }
};
