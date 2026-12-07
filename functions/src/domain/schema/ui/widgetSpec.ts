// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/widgetSpec.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Widget DSL — descrição declarativa e serializável de uma tela, renderizada pelo Kernel a partir
 * de metadata. É o que permite um plugin de terceiro entregar interface **sem uma linha de JS no
 * browser**: nada de `dangerouslySetInnerHTML`, `eval` ou estilo arbitrário; cada nó vira um
 * componente do próprio Microteia, com cor só via tema.
 *
 * A ligação a dados chegou pelo nó `report`, que nomeia um relatório do catálogo; o `metric` passou a
 * poder mostrar UMA medida dele, e a barra `filters` responde os filtros de todos os relatórios abaixo
 * dela. `when` por expressão continua pendente.
 */

import { isNamedReportPeriod } from '../report/reportPeriod';

/** Como o nó `report` se mostra: inteiro, só o gráfico ou só a tabela — sem cabeçalho nem filtros. */
export const WIDGET_REPORT_VIEWS = ['full', 'chart', 'table'] as const;
export type WidgetReportView = typeof WIDGET_REPORT_VIEWS[number];

/**
 * Como um filtro da barra pergunta. `period` oferece os períodos relativos dos relatórios; `text`, um
 * valor livre; `record` e `lookup` escolhem do que o escritório tem — os registros de uma tela, ou as
 * opções de uma lista, com a cor delas.
 */
export const WIDGET_FILTER_CONTROLS = ['period', 'text', 'record', 'lookup'] as const;
export type WidgetFilterControl = typeof WIDGET_FILTER_CONTROLS[number];

/**
 * Um filtro da barra `filters`. A resposta só chega a um relatório que a LIGUE (`bind`) — a barra não
 * adivinha qual filtro de qual relatório é "o mesmo".
 *
 * `collection` nomeia a fonte de `record` (a coleção da tela, como um campo `reference` a nomearia em
 * `refEntity`) e de `lookup` (a lista, como em `lookupCollection`). Esses dois escolhem VÁRIOS por
 * padrão — a mesma pertinência ("destes três") do filtro de referência na listagem e no relatório —, e
 * `multi: false` restringe a um. `default` é a chave da opção ou o id do registro, ou a lista deles.
 *
 * `periods` é de `period`: o que o seletor oferece, nesta ordem — nomeados ou `last-<n>-<unit>` /
 * `previous-<n>-<unit>`. Ausente = os nomeados.
 *
 * `fromContainer` é de `record` sobre a tela de container (#123): a barra começa no container escolhido no
 * topo, como o filtro `fromContainer` do relatório (#120). À parte do `default` pela mesma razão de lá — com
 * "Todos os meus" não há container, e vale o `default`.
 */
export type WidgetFilter = {
  key: string;
  label?: string;
  control?: WidgetFilterControl;
  collection?: string;
  multi?: boolean;
  default?: string | string[];
  periods?: string[];
  fromContainer?: boolean;
};

/**
 * O filtro da barra que o container de trabalho RESPONDE: `record`, declarado `fromContainer`, e sobre a
 * tela de container. As três, e não só a declaração — a mesma lição de `promptAnsweredByContainer`: o filtro
 * mal apontado receberia o id do container como resposta, e o relatório ligado voltaria vazio.
 *
 * `recordCollection` é a coleção que o filtro escolhe JÁ RESOLVIDA no escritório (a tela do pacote pode ter
 * ganhado sufixo na instalação); `containerCollection`, a tela de container dele, ou `null`.
 */
export const widgetFilterAnsweredByContainer = (
  filter: Pick<WidgetFilter, 'control' | 'fromContainer'>,
  recordCollection: string | null | undefined,
  containerCollection: string | null,
): boolean => filter.fromContainer === true
  && filter.control === 'record'
  && containerCollection !== null
  && recordCollection === containerCollection;

/** O filtro que escolhe do que o escritório TEM — e cuja resposta é, por isso, uma lista de chaves. */
export const isWidgetChoiceFilter = (filter: Pick<WidgetFilter, 'control'>): boolean =>
  filter.control === 'record' || filter.control === 'lookup';

/**
 * A resposta da barra como o RELATÓRIO a entende.
 *
 * A escolha vai sempre como LISTA, inclusive com `multi: false`: é a forma que o próprio relatório já
 * manda quando a pergunta é sobre um campo de referência ou de lista (`filterFieldOf`), e a única que
 * atende os dois operadores com que o autor a declara — `eq` com lista é "algum destes", e `in` com um
 * texto solto não acharia nada. Uma resposta vazia sai vazia; quem a converte em "sem restrição" é
 * `resolveWidgetAnswers`.
 */
export const widgetFilterAnswer = (filter: Pick<WidgetFilter, 'control'>, value: unknown): unknown => {
  if (!isWidgetChoiceFilter(filter)) return typeof value === 'string' ? value : '';
  const chosen = Array.isArray(value) ? value : [value];
  return chosen.filter((one): one is string => typeof one === 'string' && one.trim() !== '');
};

/**
 * `type`, e não `interface`, nesta e na de cima: o spec viaja como `Record<string, unknown>` no
 * `impl.widget`, e uma interface não tem a assinatura de índice que essa atribuição exige.
 *
 * O que um nó ligado a relatório responde: `prompts` fixa respostas, `bind` liga um filtro do relatório
 * (a chave) a um filtro da barra (o valor). A barra vence quando foi respondida; depois o fixo; depois o
 * padrão do próprio relatório.
 */
export type WidgetReportAnswers = {
  prompts?: Record<string, unknown>;
  bind?: Record<string, string>;
};

export type WidgetSpec =
  | { type: 'stack'; gap?: 'sm' | 'md' | 'lg'; children: WidgetSpec[] }
  | { type: 'grid'; columns?: number; children: WidgetSpec[] }
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string; muted?: boolean }
  | { type: 'markdown'; content: string }
  /**
   * Um número grande com legenda. Ou `value` (o texto, fixo), ou `report` + `measure`: o total daquela
   * medida (a primeira, sem `measure`). `compare: 'previous-period'` mostra a variação contra o período
   * anterior quando o filtro de período do relatório está num período corrente (este mês → mês passado).
   */
  | ({ type: 'metric'; label: string; value?: string; report?: string; measure?: string; compare?: 'previous-period' }
    & WidgetReportAnswers)
  | { type: 'keyValue'; items: { label: string; value: string }[] }
  | { type: 'banner'; message: string; variant?: 'info' | 'warning' }
  | { type: 'divider' }
  /**
   * UM RELATÓRIO, pelo nome.
   *
   * É a ligação a dados que o v1 não tinha — e ela é INDIRETA de propósito. Inlinar uma consulta
   * aqui poria semântica de agregação, permissão e teto de varredura dentro de um DSL de layout, e
   * criaria um segundo lugar onde declarar o que um número significa. Nomear o relatório dá o mesmo
   * poder com um nó, e não fecha a porta para um `source:` inline depois.
   */
  | ({ type: 'report'; report: string; view?: WidgetReportView } & WidgetReportAnswers)
  /** A barra de filtros de um painel: os filhos são o que ela filtra. */
  | { type: 'filters'; filters: WidgetFilter[]; children: WidgetSpec[] };

export type WidgetNodeType = WidgetSpec['type'];

export const WIDGET_NODE_TYPES: readonly WidgetNodeType[] = [
  'stack', 'grid', 'heading', 'text', 'markdown', 'metric', 'keyValue', 'banner', 'divider',
  'report', 'filters',
] as const;

/**
 * O kernel a partir do qual um painel liga dados: `metric` com relatório, `report` com respostas ou
 * vista, e a barra `filters`. Um kernel anterior IGNORA o nó desconhecido — e a barra levaria junto
 * todo o painel que está dentro dela.
 */
export const WIDGET_DATA_SINCE_KERNEL = '2.112.0';

/**
 * O filtro de ESCOLHA na barra (`record` / `lookup`). Um kernel anterior não o recusa: desenha uma caixa
 * de texto, e o leitor teria de digitar o id do cliente — o painel parece funcionar e não filtra nada.
 */
export const WIDGET_FILTER_CHOICE_SINCE_KERNEL = '2.136.0';

/**
 * O período PARAMETRIZADO na barra (`periods`, ou um `default` como `last-12-months`). Um kernel anterior
 * mostraria o seletor em branco e ignoraria a resposta no servidor: o painel abriria sem recorte, com o
 * número do ano inteiro sob o título de "últimos 12 meses" (#4).
 */
export const WIDGET_PERIOD_RELATIVE_SINCE_KERNEL = '2.139.0';

/**
 * O filtro de registro que começa no container de trabalho (#123). Um kernel anterior abre a barra vazia
 * sobre números que já são do container — o desencontro que a declaração existe para desfazer.
 */
export const WIDGET_FILTER_CONTAINER_SINCE_KERNEL = '2.163.0';

/** O kernel mínimo de cada capacidade de dados. A que não está aqui é do primeiro painel com dados. */
const WIDGET_FEATURE_SINCE_KERNEL: Readonly<Record<string, string>> = {
  'filters.record': WIDGET_FILTER_CHOICE_SINCE_KERNEL,
  'filters.lookup': WIDGET_FILTER_CHOICE_SINCE_KERNEL,
  'filters.period.relative': WIDGET_PERIOD_RELATIVE_SINCE_KERNEL,
  'filters.record.container': WIDGET_FILTER_CONTAINER_SINCE_KERNEL,
};

export const widgetFeatureSinceKernel = (feature: string): string =>
  WIDGET_FEATURE_SINCE_KERNEL[feature] ?? WIDGET_DATA_SINCE_KERNEL;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Um nó é válido quando é um objeto com `type` conhecido. Filhos são validados na recursão. */
export const isWidgetSpec = (value: unknown): value is WidgetSpec =>
  isPlainObject(value) && WIDGET_NODE_TYPES.includes(value.type as WidgetNodeType);

/** Filhos renderizáveis de um nó de layout — sempre um array, nunca `undefined`. */
export const widgetChildren = (spec: WidgetSpec): WidgetSpec[] =>
  (spec.type === 'stack' || spec.type === 'grid' || spec.type === 'filters') && Array.isArray(spec.children)
    ? spec.children
    : [];

/** O filtro de período que pede mais do que os nomeados: `periods` declarado, ou um padrão parametrizado. */
const usesRelativePeriod = (filter: WidgetFilter | undefined): boolean =>
  filter?.control === 'period'
  && ((Array.isArray(filter.periods) && filter.periods.length > 0)
    || (typeof filter.default === 'string' && filter.default !== '' && !isNamedReportPeriod(filter.default)));

/** O que o nó usa da ligação a dados — o que exige `WIDGET_DATA_SINCE_KERNEL`. */
const nodeDataFeatures = (node: WidgetSpec): string[] => {
  if (node.type === 'filters') {
    const controls = (Array.isArray(node.filters) ? node.filters : [])
      .filter((filter) => isWidgetChoiceFilter(filter ?? {}))
      .map((filter) => `filters.${filter.control}`);
    const relative = (Array.isArray(node.filters) ? node.filters : []).some(usesRelativePeriod)
      ? ['filters.period.relative']
      : [];
    const container = (Array.isArray(node.filters) ? node.filters : [])
      .some((filter) => filter?.control === 'record' && filter.fromContainer === true)
      ? ['filters.record.container']
      : [];
    return ['filters', ...controls, ...relative, ...container];
  }
  if (node.type === 'metric' && node.report !== undefined) return ['metric.report'];
  if (node.type === 'report') {
    return [
      ...(node.prompts !== undefined ? ['report.prompts'] : []),
      ...(node.bind !== undefined ? ['report.bind'] : []),
      ...(node.view !== undefined ? ['report.view'] : []),
    ];
  }
  return [];
};

/** As capacidades de dados que a árvore inteira usa, sem repetição e na ordem em que aparecem. */
export const widgetDataFeatures = (spec: unknown): string[] => {
  const found = new Set<string>();
  const walk = (node: unknown): void => {
    if (!isWidgetSpec(node)) return;
    for (const feature of nodeDataFeatures(node)) found.add(feature);
    widgetChildren(node).forEach(walk);
  };
  walk(spec);
  return [...found];
};

/** Resposta que não restringe nada: o texto vazio, a lista vazia, a ausência. */
const isEmptyAnswer = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * As respostas que um nó manda ao relatório: as fixas (`prompts`) e, por cima, as da barra que ele
 * liga (`bind`).
 *
 * `filters` traz só os filtros da barra que TÊM estado — tocados ou com padrão —, já na forma do
 * relatório (`widgetFilterAnswer`). Ausente, o nó não diz nada sobre aquele filtro, e vale o fixo ou o
 * padrão do relatório; vazio, é o leitor escolhendo "qualquer um", e vai como `null` — "sem restrição" —
 * para o padrão do relatório não voltar por cima do gesto.
 */
export const resolveWidgetAnswers = (
  node: WidgetReportAnswers,
  filters: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const answers: Record<string, unknown> = { ...(node.prompts ?? {}) };
  for (const [prompt, filter] of Object.entries(node.bind ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(filters, filter)) continue;
    answers[prompt] = isEmptyAnswer(filters[filter]) ? null : filters[filter];
  }
  return answers;
};
