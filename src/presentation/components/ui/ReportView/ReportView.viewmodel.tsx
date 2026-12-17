import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import { useReportDefinitions } from '../../../../stores/useReportDefinitions';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';
import type { ReportDefinition } from '../../../../domain/entities/Report';
import type { ReportResult } from '../../../../domain/schema/report/reportResult';
import type { ReportPrompt, ReportSpec } from '../../../../domain/schema/report/reportSpec';
import { useReportSchema } from '../../../shared/report/useReportSchema';
import { filterLiteralOf, filterTextOf, filterValueOf, promptFieldOf } from '../../../shared/report/reportFilterFields';
import type { CustomFieldValue, FieldDefinition } from '../../../../domain/entities/entitySchemas';
import type { ReportSpecIssue } from '../../../../domain/schema/report/validateReportSpec';
import { REPORT_PROMPT_PERIOD_CONTROL } from '../../../../domain/schema/report/reportPeriod';
import { useReportPeriodOptions } from '../../../shared/useReportPeriodOptions';
import type { ReportPeriodOption } from '../../../shared/useReportPeriodOptions';
import { reportDrillEnabled } from '../../../../domain/schema/report/reportSpec';
import type { ReportDrillTarget } from '../../../../domain/schema/report/aggregateRows';
import { useOpenRecord } from '../../../shared/useOpenRecord';
import { useReportGroupLabels } from '../../../shared/report/useReportGroupLabels';
import { useEnsureReportReferences } from '../../../shared/report/useEnsureReportReferences';
import { useReportExport } from '../../../shared/report/useReportCsv';
import { useAuthorization } from '../../../../stores/useAuthorization';
import { PERMISSION_AUTOMATION_MANAGE } from '../../../../domain/schema/access/kernelPermissions';
import { resolveWidgetAnswers } from '../../../../domain/schema/ui/widgetSpec';
import type { WidgetReportAnswers, WidgetReportView } from '../../../../domain/schema/ui/widgetSpec';
import { useWidgetFilterValues } from '../../../shared/widgetFilterContext';
import type { ReportFrame } from '../../../shared/report/reportFrame';
import { useNarrowedContainerTitle } from '../../../shared/report/useNarrowedContainerTitle';
import { useWorkingContainer } from '../../../../stores/useWorkingContainer';
import { promptAnsweredByContainer } from '../../../../domain/schema/report/reportPromptContainer';

/** Um filtro que o LEITOR preenche, já com o que a tela precisa para desenhá-lo. */
export interface ReportPromptField {
  key: string;
  label: string;
  /**
   * O campo do schema que o filtro compara — é ele que decide o controle. Ausente quando o caminho
   * declarado não descreve campo nenhum: aí o valor é pedido como texto, que é o que sobra.
   */
  field: FieldDefinition | undefined;
  /** O valor no FORMATO DO CAMPO, como o controle o entende. */
  value: CustomFieldValue;
  /**
   * O filtro pede um PERÍODO relativo, e não um valor: a tela oferece a lista de períodos em vez do
   * controle do campo. `periodValue` é a chave escolhida, vazia = qualquer período.
   */
  isPeriod: boolean;
  periodValue: string;
  /** As opções do seletor DESTE filtro: os `periods` que ele declara, ou os nomeados. */
  periodOptions: ReportPeriodOption[];
  required: boolean;
}

export interface ReportViewViewModel {
  report: ReportDefinition | undefined;
  spec: ReportSpec | null;
  title: string;
  description: string | null;
  result: ReportResult | null;
  isLoading: boolean;
  /** REFERÊNCIA de mensagem já resolvida, ou `null`. */
  error: string | null;
  /** Os avisos do que degradou sem impedir o relatório de rodar. */
  warnings: string[];
  /** O aviso de resultado PARCIAL — presente só quando ele é parcial de fato. */
  partial: string | null;
  /** Na série de instantâneos: quantas fotos e de quando a quando — ou que ainda não há nenhuma. */
  series: string | null;
  /**
   * O container de trabalho que estreitou o número (#107), dito na tela e no papel: um total de uma
   * empresa não pode ser lido como o do escritório. Só quando o SERVIDOR diz que estreitou.
   */
  narrowed: string | null;
  seriesPartial: string | null;
  meta: string | null;
  run: () => Promise<void>;

  prompts: ReportPromptField[];
  setPromptValue: (key: string, value: CustomFieldValue) => void;
  setPromptPeriod: (key: string, period: string) => void;
  /** Falta resposta a um filtro obrigatório — o servidor recusaria, então a tela nem pergunta. */
  canRun: boolean;
  runLabel: string;
  clearLabel: string;
  clearPrompts: () => void;
  hasPromptValues: boolean;
  exportLabel: string;
  exportXlsxLabel: string;
  printLabel: string;
  canExport: boolean;
  /** Os formatos que o relatório OFERECE — `export.<formato>: false` esconde o botão. */
  offersCsv: boolean;
  offersXlsx: boolean;
  offersPrint: boolean;
  exportCsv: () => void;
  exportXlsx: () => void;
  print: () => void;
  /** O detalhamento, quando o relatório o permite. Ausente, tabela e pivô não são clicáveis. */
  drill: ((target: ReportDrillTarget) => void) | undefined;
  drillOpen: boolean;
  drillTarget: ReportDrillTarget | null;
  drillTitle: string;
  drillRecords: Record<string, unknown>[];
  drillMatched: number;
  drillLoading: boolean;
  closeDrill: () => void;
  openDrillRecord: (recordId: string) => void;
  onPhone: boolean;
  /** O título do relatório. A aba dele no celular já o traz no alto da casca. */
  showTitle: boolean;
  /** Cabeçalho e barra de filtros: só na vista inteira — a compacta é peça de um painel. */
  showChrome: boolean;
  showChart: boolean;
  showTable: boolean;
  /** Assinar cria uma AUTOMAÇÃO: só aparece para quem pode criá-la. */
  canSubscribe: boolean;
  subscribeLabel: string;
  subscribeOpen: boolean;
  openSubscribe: () => void;
  closeSubscribe: () => void;
  /** Os filtros como estão agora — a assinatura os repete em cada execução. */
  subscribePrompts: Record<string, unknown>;
  /**
   * O corpo é a view que a extensão declarou (`reports[].view`): a barra de filtros, o gráfico e a
   * tabela padrão saem, e cabeçalho, botões e avisos ficam.
   */
  customBody: boolean;
  /** O que a view recebe por `useReportFrame()`. `null` quando o corpo é o padrão. */
  frame: ReportFrame | null;
  /** O aviso de que a view da extensão quebrou e o corpo padrão voltou. */
  bodyFailed: string | null;
  onBodyError: (error: Error) => void;
}

/**
 * Executa um relatório do catálogo e prepara o que a tela mostra.
 *
 * O `run` é chamado por efeito ao abrir, e é refeito a cada troca de relatório. Não há cache: cada
 * execução é uma pergunta ao servidor, porque é lá que a permissão de cada coleção é cobrada.
 */
/** Um spec vazio, só para o hook de CSV existir antes de o relatório ser encontrado. */
const EMPTY_SPEC: ReportSpec = {
  v: 1,
  dataset: { table: '' },
  shape: { kind: 'tabular', columns: [] },
};

export const useReportViewViewModel = (
  reportKey: string,
  tabKey?: string,
  answers?: WidgetReportAnswers,
  view: WidgetReportView = 'full',
  hasBody = false,
): ReportViewViewModel => {
  const { getReport, runReport } = useReportDefinitions();
  const { setTabTitle } = useWorkspace();
  const label = useLabel();
  const formatters = useLocaleFormat();
  const t = useT('core.reports');

  const report = getReport(reportKey);
  const spec = report?.spec ?? null;

  const [result, setResult] = useState<ReportResult | null>(null);
  const [issues, setIssues] = useState<ReportSpecIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [narrowedId, setNarrowedId] = useState<string | null>(null);
  const containerTitle = useNarrowedContainerTitle();
  /** Já houve uma execução: a troca de quem executa (o container, #107) a refaz. */
  const hasRunRef = useRef(false);
  /**
   * O que o LEITOR mexeu, por chave. Ausente = ainda não tocou, e vale o padrão do autor.
   *
   * A diferença entre "não tocou" e "apagou" é o que decide se o padrão volta: a chave tocada vai ao
   * servidor como resposta — vazia quer dizer "sem restrição" —, e a não tocada vai com o padrão.
   */
  const [promptValues, setPromptValues] = useState<Record<string, string>>({});
  const [drillState, setDrillState] = useState<{
    target: ReportDrillTarget;
    title: string;
    records: Record<string, unknown>[];
    matched: number;
    loading: boolean;
  } | null>(null);
  const openRecord = useOpenRecord();
  const onPhone = useWorkspaceDevice() === 'phone';
  const { can } = useAuthorization();
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [lastPayload, setLastPayload] = useState<Record<string, unknown>>({});
  /** A view da extensão quebrou ao desenhar: a aba volta ao corpo padrão, e diz por quê. */
  const [bodyFailed, setBodyFailed] = useState(false);
  const customBody = hasBody && view === 'full' && !bodyFailed;

  /*
   * As respostas que vêm de FORA — as fixas de um nó do painel e as da barra que ele liga. Por texto,
   * pela mesma razão do `useMemo` abaixo: remontadas a cada render, elas mudariam a identidade de quem
   * executa e o relatório rodaria de novo sem nada ter mudado.
   */
  const filterValues = useWidgetFilterValues();
  const fixedKey = JSON.stringify(resolveWidgetAnswers(answers ?? {}, filterValues));
  const fixed = useMemo(() => JSON.parse(fixedKey) as Record<string, unknown>, [fixedKey]);

  // Memoizado, e não derivado solto: um `?? []` cria um array novo a cada render, e o `useMemo`
  // abaixo passaria a recalcular sempre — refazendo a lista a cada tecla digitada num filtro. O filtro
  // já respondido de fora não é perguntado de novo ao leitor.
  const declaredPrompts = useMemo<ReportPrompt[]>(
    () => (spec?.presentation?.prompts ?? [])
      .filter((prompt) => !Object.prototype.hasOwnProperty.call(fixed, prompt.key)),
    [spec, fixed],
  );
  const reportSchema = useReportSchema(spec);

  const fieldByPath = useCallback(
    (path: string): FieldDefinition | undefined => promptFieldOf(reportSchema.ctx, reportSchema.table, path),
    [reportSchema],
  );

  /**
   * Executa com os valores que LHE PASSAM, e não com os que estão no estado.
   *
   * A diferença não é de estilo: enquanto o valor dos filtros era dependência desta função, ela
   * mudava de identidade a cada tecla — e o efeito que executa ao abrir a aba disparava junto. Um
   * relatório sobre dez mil registros era refeito no servidor letra por letra, e a resposta que
   * chegava por último nem sempre era a da última pergunta.
   */
  /**
   * O texto inicial de um filtro: o padrão LITERAL do autor. Um padrão por expressão (`today()`) não
   * tem texto a mostrar — ele é resolvido no servidor, e o filtro aparece vazio até o leitor mexer.
   */
  const literalDefault = useCallback((prompt: ReportPrompt): string => {
    if (prompt.default?.kind !== 'Literal') return '';
    const value = prompt.default.value;
    return prompt.control === REPORT_PROMPT_PERIOD_CONTROL
      ? (typeof value === 'string' ? value : '')
      : filterTextOf(value as CustomFieldValue);
  }, []);

  /**
   * O container de trabalho como resposta inicial do filtro ligado a ele (#120); `null` sem escolha — "Todos
   * os meus" —, quando vale o padrão do autor. Vem ANTES do padrão pela mesma regra do servidor.
   */
  const { collection: containerCollection, selectedId: containerId } = useWorkingContainer();
  const containerStart = useCallback(
    (prompt: ReportPrompt): string | null => (
      containerId && promptAnsweredByContainer(reportSchema.ctx, reportSchema.table, prompt, containerCollection)
        ? containerId
        : null
    ),
    [containerId, containerCollection, reportSchema],
  );

  const effectiveText = useCallback(
    (prompt: ReportPrompt, values: Record<string, string>): string => {
      if (Object.prototype.hasOwnProperty.call(values, prompt.key)) return values[prompt.key];
      return containerStart(prompt) ?? literalDefault(prompt);
    },
    [containerStart, literalDefault],
  );

  /**
   * Os filtros como vão ao servidor. Vai NO TIPO DO CAMPO o que tem resposta. O filtro que o leitor
   * tocou e deixou vazio vai como `null` — "sem restrição", e o padrão não volta por cima dele —; o que
   * ninguém tocou e tem padrão por expressão nem vai, para o servidor resolver o padrão.
   *
   * Uma função só para a execução e para o detalhamento: o recorte detalhado TEM de ser o do número
   * clicado, com os mesmos filtros.
   */
  const promptPayload = useCallback((values: Record<string, string>): Record<string, unknown> => {
    const filled: Record<string, unknown> = {};
    for (const prompt of declaredPrompts) {
      const touched = Object.prototype.hasOwnProperty.call(values, prompt.key);
      if (!touched && containerStart(prompt) === null && prompt.default && prompt.default.kind !== 'Literal') continue;
      const text = effectiveText(prompt, values).trim();
      if (text === '') {
        if (touched) filled[prompt.key] = null;
        continue;
      }
      filled[prompt.key] = prompt.control === REPORT_PROMPT_PERIOD_CONTROL
        ? text
        : filterLiteralOf(fieldByPath(prompt.path), text);
    }
    return { ...filled, ...fixed };
  }, [declaredPrompts, effectiveText, containerStart, fieldByPath, fixed]);

  /**
   * Executa com estas respostas, já na forma do servidor, e as LEMBRA: é com elas que a assinatura
   * repete a pergunta quando o corpo é uma view da extensão, que não tem a barra padrão.
   */
  const runPayload = useCallback(async (filled: Record<string, unknown>) => {
    if (!report) return;
    hasRunRef.current = true;
    setIsLoading(true);
    setError(null);
    setLastPayload(filled);
    try {
      const outcome = await runReport({ reportId: report.id, prompts: filled });
      setResult(outcome.result);
      setNarrowedId(outcome.container ?? null);
      setIssues(outcome.issues ?? []);
      setError(outcome.error ? label(outcome.error, outcome.errorParams) : null);
    } catch (caught) {
      setResult(null);
      setNarrowedId(null);
      setError(caught instanceof Error ? label(caught.message, errorParamsOf(caught)) : String(caught));
    } finally {
      setIsLoading(false);
    }
  }, [report, runReport, label]);

  const runWith = useCallback(
    (values: Record<string, string>) => runPayload(promptPayload(values)),
    [runPayload, promptPayload],
  );

  const run = useCallback(() => runWith(promptValues), [runWith, promptValues]);

  const reportTitle = report ? label(report.title) : '';

  const periodOptionsOf = useReportPeriodOptions();

  const prompts = useMemo<ReportPromptField[]>(
    () => declaredPrompts.map((prompt) => {
      const name = prompt.label ? label(prompt.label) : prompt.path;
      const isPeriod = prompt.control === REPORT_PROMPT_PERIOD_CONTROL;
      const text = effectiveText(prompt, promptValues);
      return {
        key: prompt.key,
        label: prompt.required === true ? t('prompts.required', { label: name }) : name,
        field: isPeriod ? undefined : fieldByPath(prompt.path),
        value: isPeriod ? '' : filterValueOf(fieldByPath(prompt.path), text),
        isPeriod,
        periodValue: isPeriod ? text : '',
        periodOptions: isPeriod ? periodOptionsOf(prompt.periods, text) : [],
        required: prompt.required === true,
      };
    }),
    [declaredPrompts, fieldByPath, promptValues, label, effectiveText, t, periodOptionsOf],
  );

  const missingRequired = useMemo(
    () => declaredPrompts.some((prompt) => prompt.required === true
      && !(prompt.default && prompt.default.kind !== 'Literal'
        && !Object.prototype.hasOwnProperty.call(promptValues, prompt.key))
      && effectiveText(prompt, promptValues).trim() === ''),
    [declaredPrompts, promptValues, effectiveText],
  );

  /**
   * Abrir a aba executa o relatório — MENOS quando ele pergunta algo a quem o abre. Os efeitos que executam
   * moram abaixo de `currentPayload`, porque são eles também que refazem a pergunta quando quem responde muda.
   *
   * Executá-lo antes da resposta é gastar a varredura inteira do servidor para mostrar o que ninguém
   * pediu: o relatório que existe PARA ser filtrado por mês abria com o ano todo, e quem o abriu
   * esperava por um número que ia trocar. Com pergunta, a tela espera o gesto de executar; sem
   * pergunta, não há o que esperar.
   *
   * O `setState` síncrono é o `setIsLoading(true)` de dentro de `runPayload` — ele PRECISA acontecer
   * antes do await, senão a tela fica parada sem dizer que está buscando.
   */
  /*
   * O relatório cujos filtros TODOS têm padrão também abre executado: o autor já escolheu o recorte
   * de abertura ("este mês"), e esperar o gesto seria pedir ao leitor que confirmasse o óbvio.
   */
  const opensAnswered = declaredPrompts.every((prompt) => prompt.default !== undefined || containerStart(prompt) !== null);

  // A aba passa a se chamar como o RELATÓRIO. É por esse nome que a pessoa reconhece a aba aberta —
  // "Relatório" é o nome do tipo, e três abas com o mesmo nome não se distinguem.
  useEffect(() => {
    if (tabKey && reportTitle) setTabTitle(tabKey, reportTitle);
  }, [tabKey, reportTitle, setTabTitle]);

  const warnings = useMemo(
    () => issues
      .filter((issue) => issue.severity === 'warning')
      .map((issue) => label(issue.error, issue.errorParams)),
    [issues, label],
  );

  // O aviso de PARCIAL só existe quando o resultado é parcial. Um relatório que não diz que é
  // parcial é a única falha deste desenho que o leitor não teria como notar.
  const partial = result && !result.complete
    ? t(result.totalsExact ? 'result.partial-total-exact' : 'result.partial', {
        scanned: formatters.formatNumber(result.scanned, { maximumFractionDigits: 0 }),
      })
    : (result && !result.completeGroups ? t('result.partial-groups') : null);

  // A série de instantâneos diz de onde vem o número: quantas fotos, de quando a quando — e que cada uma
  // reflete a visão da automação que a tirou, não a de quem lê agora.
  const seriesInfo = result?.series;
  const series = seriesInfo
    ? (seriesInfo.snapshots === 0 || !seriesInfo.first || !seriesInfo.last
      ? t('series.empty')
      : t('series.summary', {
          count: formatters.formatNumber(seriesInfo.snapshots, { maximumFractionDigits: 0 }),
          first: formatters.formatDate(seriesInfo.first),
          last: formatters.formatDate(seriesInfo.last),
        }))
    : null;
  const seriesPartial = seriesInfo?.partial ? t('series.partial') : null;

  /**
   * As respostas da pergunta que está na tela. Com a barra padrão, são as dela; com a view da extensão,
   * as que a view mandou por último — a barra padrão nem aparece.
   */
  const currentPayload = useCallback(
    (): Record<string, unknown> => (customBody ? lastPayload : promptPayload(promptValues)),
    [customBody, lastPayload, promptPayload, promptValues],
  );

  // A primeira execução, pela regra de abertura acima.
  useEffect(() => {
    if (opensAnswered && !hasRunRef.current) void runWith({});
  }, [opensAnswered, runWith]);

  /*
   * Depois dela, mudou QUEM RESPONDE — o container de trabalho (#107), que troca a identidade de
   * `runReport` —, o relatório ou as respostas de fora: o relatório roda de novo com a PERGUNTA QUE ESTÁ
   * NA TELA. Com as respostas de abertura, a barra mostraria um filtro e o número seria de outro; sem
   * rodar, o número da empresa anterior ficava sob o nome da nova.
   *
   * `runPayload` é lido pela ref, e não é dependência: ele muda com o `label`, e um rótulo que mudasse a
   * cada render faria cada resposta disparar a pergunta seguinte, sem fim.
   */
  const runPayloadRef = useRef(runPayload);
  const payloadRef = useRef(currentPayload);
  const unansweredRef = useRef(false);
  useEffect(() => {
    runPayloadRef.current = runPayload;
    payloadRef.current = currentPayload;
    unansweredRef.current = missingRequired && !customBody;
  }, [runPayload, currentPayload, missingRequired, customBody]);
  // Por TEXTO: a função que monta a pergunta muda de identidade sem a pergunta mudar.
  const openingKey = useMemo(() => JSON.stringify(promptPayload({})), [promptPayload]);
  const armedRef = useRef(false);
  useEffect(() => {
    if (!armedRef.current) {
      armedRef.current = true;
      return;
    }
    if (!hasRunRef.current) return;
    /*
     * O obrigatório que seguia o container ficou sem resposta — a troca foi para "Todos os meus" (#120). A
     * pergunta não vai ao servidor, que a recusaria, e o número do container anterior sai da tela: ele
     * ficaria sob uma barra que já não o descreve. O relatório volta a esperar o gesto de executar.
     */
    if (unansweredRef.current) {
      hasRunRef.current = false;
      setResult(null);
      setNarrowedId(null);
      return;
    }
    void runPayloadRef.current({ ...payloadRef.current(), ...fixed });
  }, [runReport, report, openingKey, fixed]);

  const frame = useMemo<ReportFrame | null>(
    () => (report && customBody
      ? {
          report,
          result,
          isLoading,
          prompts: lastPayload,
          run: (prompts) => runPayload({ ...(prompts ?? {}), ...fixed }),
        }
      : null),
    [report, customBody, result, isLoading, lastPayload, runPayload, fixed],
  );

  const groupLabel = useReportGroupLabels(spec ?? EMPTY_SPEC);
  useEnsureReportReferences(spec, result);

  const drill = useCallback(async (target: ReportDrillTarget) => {
    if (!report) return;
    const path = [...target.keys, ...(target.column ?? [])];
    const title = path.length > 0
      ? path.map((entry) => groupLabel(entry)).join(' / ')
      : t('table.total');
    setDrillState({ target, title, records: [], matched: 0, loading: true });
    try {
      const outcome = await runReport({ reportId: report.id, prompts: currentPayload(), drill: target });
      if (outcome.error) {
        setDrillState(null);
        setError(label(outcome.error, outcome.errorParams));
        return;
      }
      setDrillState({
        target,
        title,
        records: outcome.drill?.records ?? [],
        matched: outcome.drill?.matched ?? 0,
        loading: false,
      });
    } catch (caught) {
      setDrillState(null);
      setError(caught instanceof Error ? label(caught.message, errorParamsOf(caught)) : String(caught));
    }
  }, [report, groupLabel, t, runReport, currentPayload, label]);

  // O detalhamento aberto é DESTE número: quando o relatório roda de novo, é refeito junto, ou mostraria os
  // registros do número anterior. Depois do efeito que atualiza a ref, para perguntar já com o `runReport` novo.
  const redrillRef = useRef<() => void>(() => {});
  useEffect(() => {
    redrillRef.current = () => {
      if (!drillState) return;
      if (unansweredRef.current) setDrillState(null);
      else void drill(drillState.target);
    };
  }, [drillState, drill]);
  useEffect(() => { redrillRef.current(); }, [runReport, report, openingKey, fixed]);

  const exportAs = useReportExport(spec ?? EMPTY_SPEC, result, report ? label(report.title) : '');
  const offered = spec?.presentation?.export;

  return {
    report,
    spec,
    title: reportTitle,
    description: report?.description ? label(report.description) : null,
    result,
    isLoading,
    error,
    warnings,
    partial,
    series,
    seriesPartial,
    narrowed: narrowedId && result ? t('result.narrowed', { container: containerTitle(narrowedId) ?? narrowedId }) : null,
    meta: result ? t('result.meta', {
      count: formatters.formatNumber(result.scanned, { maximumFractionDigits: 0 }),
      at: formatters.formatDateTime(result.generatedAt),
    }) : null,
    run,
    prompts,
    setPromptValue: (key, value) => setPromptValues((current) => {
      const text = filterTextOf(value);
      // Escolher de volta o próprio container é DEIXAR de mexer: o filtro volta a segui-lo, e a troca de
      // container no topo o atualiza (#120) — uma resposta igual à do topo não é uma escolha à parte.
      const prompt = declaredPrompts.find((one) => one.key === key);
      if (prompt && containerStart(prompt) === text) {
        const released = { ...current };
        delete released[key];
        return released;
      }
      return { ...current, [key]: text };
    }),
    setPromptPeriod: (key, period) =>
      setPromptValues((current) => ({ ...current, [key]: period })),
    canRun: !missingRequired,
    runLabel: t('prompts.run'),
    clearLabel: t('prompts.clear'),
    // Limpar é RESPONDER "sem restrição" a cada filtro — e não voltar aos padrões: quem limpa quer ver
    // tudo, e o padrão que reaparecesse desfaria o gesto.
    clearPrompts: () => setPromptValues(Object.fromEntries(declaredPrompts.map((prompt) => [prompt.key, '']))),
    hasPromptValues: declaredPrompts.some((prompt) => effectiveText(prompt, promptValues).trim() !== ''),
    exportLabel: t('toolbar.export'),
    exportXlsxLabel: t('toolbar.export-xlsx'),
    printLabel: t('toolbar.print'),
    canExport: result !== null,
    // No celular o relatório é para ler: exportar, imprimir e assinar são da versão completa.
    offersCsv: !onPhone && offered?.csv !== false,
    offersXlsx: !onPhone && offered?.xlsx !== false,
    offersPrint: !onPhone && offered?.pdf !== false,
    exportCsv: () => exportAs('csv'),
    exportXlsx: () => exportAs('xlsx'),
    // O navegador compõe a página e oferece "Salvar como PDF". A folha de impressão está no
    // `GlobalStyles`, e é ela que decide o que aparece no papel.
    print: () => window.print(),
    drill: spec && reportDrillEnabled(spec) ? (target) => { void drill(target); } : undefined,
    drillOpen: drillState !== null,
    drillTarget: drillState?.target ?? null,
    drillTitle: drillState?.title ?? '',
    drillRecords: drillState?.records ?? [],
    drillMatched: drillState?.matched ?? 0,
    drillLoading: drillState?.loading === true,
    closeDrill: () => setDrillState(null),
    openDrillRecord: (recordId) => {
      if (spec) openRecord(spec.dataset.table, recordId);
    },
    onPhone,
    showTitle: !(onPhone && tabKey !== undefined),
    showChrome: view === 'full',
    showChart: view !== 'table',
    showTable: view !== 'chart',
    // O pessoal fica fora das automações: a assinatura roda como sistema e avisa outras pessoas.
    canSubscribe: !onPhone && report !== undefined && !report.ownerId && can(PERMISSION_AUTOMATION_MANAGE),
    subscribeLabel: t('subscribe.action'),
    subscribeOpen,
    openSubscribe: () => setSubscribeOpen(true),
    closeSubscribe: () => setSubscribeOpen(false),
    subscribePrompts: subscribeOpen ? currentPayload() : {},
    customBody,
    frame,
    bodyFailed: bodyFailed ? t('view.failed') : null,
    onBodyError: (caught: Error) => {
      console.error(`[report ${reportKey}]`, caught);
      setBodyFailed(true);
    },
  };
};
