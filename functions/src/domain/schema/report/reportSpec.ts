// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportSpec.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportSpec.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { NumericAggregationOp } from '../fieldRules';
import { extractFieldExpressionPaths } from '../fieldExpression';
import { parsePath, resolvePath } from '../pathResolver';
import type { SchemaContext } from '../pathResolver';
import { resolveQueryTable } from '../querySpec';
import type { QueryOperator, QueryOrderBy, QueryPredicate, QuerySpec } from '../querySpec';
import type { InputMapping } from '../../entities/Workflow';
import { collectionPermissionId } from '../access/permission';

/**
 * O MAJOR do FORMATO — e nada mais.
 *
 * Toda evolução aditiva o deixa em 1; ele só se move numa quebra total, e uma quebra total é a única
 * coisa que autoriza um kernel a recusar o relatório inteiro sem olhar dentro dele.
 *
 * Existe apesar de `Contribution.apiVersion` porque o relatório do ESCRITÓRIO não é contribuição
 * nenhuma: é dado do tenant, gravado num documento, e precisa se descrever sozinho.
 */
export const REPORT_SPEC_VERSION = 1;

/**
 * De onde as linhas vêm. Aberto por string no ÚNICO lugar em que fechá-lo custaria um major.
 *
 * Hoje só existe `collection`. No dia em que `join` nascer, um kernel que não o conheça precisa
 * PARAR — e é este discriminante que o faz parar. Sem ele, o kernel velho leria `table`, produziria
 * um relatório sobre um lado do join e o rotularia com o título do todo: um número plausível e
 * errado, que é a única falha que este contrato não pode admitir.
 */
export type ReportDatasetKind = string;

/** A série de INSTANTÂNEOS de outro relatório — `table` é a chave dele. Ver `reportSnapshot.ts`. */
export const REPORT_SNAPSHOT_DATASET_KIND = 'snapshot';

/** Os GRUPOS de um rollup da coleção (#62) — `table` é a coleção, `rollup` o nome. Ver `reportRollup.ts`. */
export const REPORT_ROLLUP_DATASET_KIND = 'rollup';

export const REPORT_DATASET_KINDS: readonly ReportDatasetKind[] = [
  'collection',
  REPORT_SNAPSHOT_DATASET_KIND,
  REPORT_ROLLUP_DATASET_KIND,
];

export const DEFAULT_REPORT_DATASET_KIND = 'collection';

/**
 * Os baldes de data — o `bin` do Vega-Lite, a `granularity` do Cube. Sem eles, uma dimensão de data
 * produz um grupo por registro, e "faturamento por mês" seria impossível de declarar.
 */
export type ReportGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year';

export const REPORT_GRANULARITIES: readonly ReportGranularity[] =
  ['day', 'week', 'month', 'quarter', 'year'];

/** Lê de volta uma granularidade declarada, devolvendo `undefined` para a que este kernel não conhece. */
export const reportGranularityOf = (value: unknown): ReportGranularity | undefined =>
  REPORT_GRANULARITIES.find((granularity) => granularity === value);

export interface ReportValueFormat {
  /** Aberto: `number`, `integer`, `currency`, `percent`, `date`, `duration` hoje. */
  kind?: string;
  decimals?: number;
  /** Preset do MESMO catálogo de `fieldRulePresets` que o campo usa — nunca um catálogo paralelo. */
  preset?: string;
}

/**
 * O que se pode AGRUPAR e PROJETAR.
 *
 * `key` é a identidade DENTRO do relatório, e é por ela que `shape` e `presentation` a citam — nunca
 * pelo `path`. A indireção é o que compra anos: trocar o caminho medido, mudar o balde ou promover a
 * dimensão a calculada é mudança de UMA entrada daqui, e nenhuma das outras camadas muda uma letra.
 */
/**
 * Uma FAIXA de uma dimensão numérica. O valor cai na primeira faixa cujo `lt` ele não alcança; a faixa
 * sem `lt` recebe o resto. A ordem declarada é a ordem do relatório — "0–30, 31–60, 61–90, 90+" não se
 * ordena pela chave.
 */
export type ReportBucket = {
  key: string;
  /** Referência `@ns/chave` numa extensão; o que o escritório digitou passa intacto. */
  label?: string;
  /** Limite SUPERIOR, exclusivo. Ausente: a faixa do resto. */
  lt?: number;
};

export interface ReportDimension {
  key: string;
  /**
   * Caminho no registro, com hop de FK (`client.name`). MESMA gramática de `QuerySpec.projections`,
   * mesmo `resolvePath`, mesma hidratação — é o que dispensa um mecanismo de join na v1. Ignorado
   * quando a dimensão é calculada (`expression`).
   */
  path: string;
  /**
   * A dimensão CALCULADA por linha — a mesma linguagem do `includeWhen`, sobre o mesmo escopo. É o
   * "dias em atraso" de um aging, a "faixa de valor" de um funil: o que o registro não guarda, mas
   * deriva. Com ela, `path` não é lido.
   */
  expression?: string;
  /** Faixas numéricas sobre o valor da dimensão — calculado ou lido. Ver `ReportBucket`. */
  buckets?: ReportBucket[];
  /** Referência `@ns/chave` numa extensão; o que o escritório digitou passa INTACTO por `useLabel`. */
  label?: string;
  /**
   * O BALDE. Só significa algo sobre data; sobre outro tipo é ignorado com aviso. Valor desconhecido
   * degrada para o VALOR CRU, jamais para um balde diferente: um mês exibido como dia é uma tabela
   * grande; um mês exibido como trimestre é uma mentira.
   */
  granularity?: ReportGranularity;
  /**
   * Fuso em que o balde é cortado (IANA). Ausente = UTC. Sem ele, "vendas de segunda" muda de dia
   * conforme quem abre o relatório — e ninguém descobre.
   */
  timeZone?: string;
  /**
   * A ordem dos membros deste nível. `by` ausente ou `'key'` ordena pelo valor do grupo; a CHAVE de
   * uma medida ordena pelo valor dela naquele grupo — é o "Top N" (`dir: 'desc'` + `limit`). `'label'`
   * continua previsto e não executado: o rótulo de um grupo é resolvido na tela, no idioma de quem lê,
   * e o servidor que corta o nível não o conhece.
   */
  sort?: { by?: 'key' | 'label' | string; dir?: 'asc' | 'desc' };
  /**
   * Teto de membros distintos DESTE nível: ficam os primeiros, na ordem de `sort`.
   *
   * Sem `others`, o excedente sai da tabela e o total geral continua somando as linhas todas. Por isso
   * o corte marca o resultado como PARCIAL: as linhas visíveis não fecham com o próprio total, e isso
   * precisa estar dito na tela, no CSV e na impressão.
   */
  limit?: number;
  /**
   * Com `limit`, o excedente vira UM grupo residual — "Outros" — em vez de sair da tabela.
   *
   * É o que faz um Top 10 fechar com o próprio total: as dez linhas mais a residual somam o mesmo que
   * o total geral, e o resultado deixa de ser parcial. O grupo residual tem a chave reservada
   * `REPORT_OTHERS_KEY`, e é ela que a tela traduz.
   */
  others?: boolean;
  /**
   * A ÁRVORE (#127): a referência aponta para uma tela que aponta para si mesma (a categoria e a categoria
   * pai), e o nível mostra cada nó com o título dele e a soma de tudo abaixo — de profundidade variável, sem
   * declarar um nível por andar. Os nós são lidos a cada execução: mover um nó muda os totais sem regravar
   * registro nenhum. Só no ÚLTIMO nível de um `summary`.
   */
  tree?: ReportDimensionTree;
}

export interface ReportDimensionTree {
  /** O campo de referência, NA TELA APONTADA, que aponta para o nó pai na mesma tela. */
  parentField: string;
  /** Mostra também o nó sem nada abaixo dele. Ausente = só os nós com linha. */
  showEmpty?: boolean;
}

/**
 * A chave do grupo residual de um nível com `others`. Começa por um caractere de controle para nunca
 * colidir com um valor que alguém digitou — o mesmo cuidado do separador das chaves compostas.
 */
export const REPORT_OTHERS_KEY = '\u001eothers';

interface ReportMeasureBase {
  key: string;
  label?: string;
  format?: ReportValueFormat;
}

/**
 * A medida agregada. `kind` ausente é `aggregate` — e mudar esse padrão é QUEBRA ainda que nenhum
 * JSON mude, porque todo spec gravado hoje omite o campo.
 */
export interface ReportAggregateMeasure extends ReportMeasureBase {
  kind?: 'aggregate';
  /**
   * O MESMO vocabulário NUMÉRICO do agregado de campo (`FieldAggregation.op`). Uma segunda lista de
   * operações seria a primeira divergência silenciosa entre o total de um relatório e o total de um
   * campo. `latest` fica de fora: ele copia um valor, e uma medida tem de ser número.
   */
  op: NumericAggregationOp;
  /** Caminho medido. Obrigatório salvo em `count`. */
  path?: string;
  /**
   * A MEDIDA FILTRADA do Cube: restringe esta medida, e só ela. O valor pode ser a RESPOSTA de um filtro do
   * leitor (`ReportPromptOperand`) — o saldo anterior e o movimento do período, lado a lado (#126).
   */
  filter?: ReportMeasurePredicate[];
  distinct?: boolean;
}

/** Os limites de um filtro de PERÍODO que um filtro de medida pode ler: o primeiro dia e o dia seguinte ao último. */
export const REPORT_PROMPT_BOUNDS = ['from', 'until'] as const;

export type ReportPromptBound = typeof REPORT_PROMPT_BOUNDS[number];

/**
 * A resposta de um filtro do LEITOR usada como valor de um filtro de medida (#126).
 *
 * Mora no relatório e não no `InputMapping`: aquele vocabulário é fechado e é do motor de automação, que
 * não sabe o que é um filtro do leitor. Ela é trocada por um `Literal` antes de qualquer `resolveMapping`.
 *
 * O valor é a resposta EFETIVA — a do leitor, a do container, ou o `default` —, a mesma que recorta a
 * leitura, e não o que chegou no pedido. Era essa a armadilha do `Event`: na tela ele lia a resposta, e no
 * passo `run-report` o evento que disparou a automação, com o mesmo rótulo na coluna.
 */
export interface ReportPromptOperand {
  kind: 'Prompt';
  /** A `key` de um filtro de `presentation.prompts`, que tem de ser obrigatório. */
  key: string;
  /** Só num filtro de PERÍODO, e obrigatório nele: o período é um intervalo, e a comparação é com um dia. */
  bound?: ReportPromptBound;
}

/** O predicado de uma medida: o do `QuerySpec`, com a resposta de um filtro do leitor como valor possível. */
export interface ReportMeasurePredicate {
  path: string;
  op: QueryOperator;
  value?: InputMapping | ReportPromptOperand;
}

export const isReportPromptOperand = (value: unknown): value is ReportPromptOperand =>
  typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'Prompt';

/**
 * A medida CALCULADA — razão, percentual, ticket médio. Um kernel que não a saiba fazer recusa pelo
 * NOME dela (`requires`), em vez de somar sem ela.
 *
 * A expressão vê as OUTRAS medidas, por chave, e nunca o registro: uma razão de médias não é a média
 * das razões, e deixar a expressão enxergar a linha convidaria exatamente esse erro. É avaliada
 * depois da agregação, em cada linha, subtotal, célula e total (`evaluateComputedMeasure`).
 */
export interface ReportComputedMeasure extends ReportMeasureBase {
  kind: 'computed';
  expression: string;
}

export type ReportMeasure = ReportAggregateMeasure | ReportComputedMeasure;

/** `kind` ausente é `aggregate`; é a leitura única desse padrão, para ninguém reinventá-la. */
export const isAggregateMeasure = (measure: ReportMeasure): measure is ReportAggregateMeasure =>
  measure.kind === undefined || measure.kind === 'aggregate';

/** Se o registro do relatório precisa ter ou NÃO ter os relacionados. */
export const REPORT_RELATED_MODES = ['with', 'without'] as const;
export type ReportRelatedMode = typeof REPORT_RELATED_MODES[number];

/**
 * Os registros de OUTRA coleção que apontam para o do relatório — a pergunta "com" ou "sem" filhos.
 *
 * Não é o `join` (o discriminante de `dataset.kind` continua reservado para ele): nenhuma coluna do filho
 * entra no relatório, e nenhum número muda de linha. O filho só DECIDE se o registro do relatório entra —
 * é um filtro, e por isso mora em `dataset`, ao lado de `where` e `includeWhen`, e um kernel que não o
 * conheça RECUSA o relatório pelo token `dataset.related` em vez de contar todo mundo.
 */
export interface ReportRelated {
  /** A coleção dos relacionados (o pedido, a parcela). */
  table: string;
  /** O campo de referência, NO RELACIONADO, que aponta para a coleção do relatório (`clienteId`). */
  via: string;
  mode: ReportRelatedMode;
  /** Só contam os relacionados que atendem — o filtro fixo, com a gramática de `dataset.where`. */
  where?: QueryPredicate[];
  /** Só contam os relacionados para os quais a expressão vale — "nos últimos 90 dias". Sobre o RELACIONADO. */
  includeWhen?: string;
}

export interface ReportDataset {
  /** Ausente = `collection`. Mudar este padrão é QUEBRA, ainda que nenhum JSON mude. */
  kind?: ReportDatasetKind;
  /**
   * A COLEÇÃO. Num pacote é a chave de TEMPLATE da tela, reescrita para a chave instalada por
   * `materializeReport` — a coleção pode ganhar sufixo no escritório de destino.
   */
  table: string;
  /** O filtro FIXO do relatório. Reuso literal do predicado do `QuerySpec`, `InputMapping` incluso. */
  where?: QueryPredicate[];
  /**
   * O filtro por EXPRESSÃO — a pergunta feita sobre a LINHA, e a linha entra no relatório quando ela
   * responde verdadeiro.
   *
   * É o MESMO idioma do `hiddenWhen` de uma ação e do `validate` de um campo, com o mesmo catálogo de
   * funções: o escopo é o registro, plano por chave, e uma referência é navegada pelo nome do
   * apontado (`cliente.cidade`).
   *
   * Existe AO LADO de `where`, não em vez dele, porque são duas coisas diferentes. Um predicado
   * compara UM caminho com UM valor, e é ele que desce ao Firestore como igualdade rasa — é a
   * varredura mais barata que o relatório tem. Esta é a pergunta que nenhuma lista de predicados
   * escreve: dois campos comparados entre si, uma conta, uma data relativa a hoje, um OU no meio de
   * dois ES. Ela é sempre avaliada em MEMÓRIA, sobre o que a varredura trouxe, e por isso ela restringe
   * o resultado sem nunca ampliar o que foi lido.
   *
   * Mora em `dataset` porque muda o NÚMERO, e é essa posição que faz um kernel que não a conheça
   * RECUSAR o relatório pelo nome dela — em vez de somar, calado, justamente as linhas que ela exclui.
   */
  includeWhen?: string;
  /**
   * O registro entra só se TEM — ou só se NÃO TEM — registros de outra coleção apontando para ele: os
   * clientes sem pedido nos últimos 90 dias, os contratos com parcela vencida. Várias entradas valem
   * juntas (E). Ver `ReportRelated`.
   */
  related?: ReportRelated[];
  /** Com `kind: 'rollup'`, o NOME do rollup que a tela de `table` declara. */
  rollup?: string;
  dimensions?: ReportDimension[];
  measures?: ReportMeasure[];
  /** Teto de registros VARRIDOS. Pedido acima do teto do executor é grampeado, nunca recusado. */
  scanLimit?: number;
}

/**
 * UM nível de agrupamento.
 *
 * É objeto, e não `string`, porque o subtotal é propriedade DO NÍVEL — não da lista de níveis. Uma
 * lista paralela de "quais níveis subtotalizam" dessincroniza na primeira reordenação, e a
 * dessincronia aparece como um subtotal no lugar errado.
 */
export interface ReportGroupLevel {
  /** Chave de uma `ReportDimension`. NUNCA um caminho. */
  dimension: string;
  subtotal?: boolean;
  collapsed?: boolean;
}

/** O registro é a linha — e a lista pode ser QUEBRADA em grupos sem deixar de mostrar os registros. */
export interface ReportTabularShape {
  kind: 'tabular';
  /** Chaves de DIMENSÃO, na ordem das colunas. Uma medida aqui é erro nomeado. */
  columns: string[];
  /**
   * Os níveis que quebram a lista em grupos. Ausente ou vazio = lista corrida.
   *
   * É a LISTA AGRUPADA, e ela não é `summary` com detalhe: no resumo o grupo SUBSTITUI os registros
   * — ele é a resposta —, e aqui o grupo os EMOLDURA. Um relatório que responde "quanto cada cliente
   * deve" e um que responde "o que cada cliente deve" são perguntas diferentes, e a segunda não
   * tinha como ser declarada: quem punha as dimensões numa dobra agrupada perdia as colunas, porque
   * cada dimensão virava um nível de recuo.
   *
   * Array desde o dia um, e não uma chave só, porque o custo é o mesmo: `buildTree` já percorre N
   * níveis, e é a mesma recursão que o resumo e o pivô usam. Fechar em um nível agora obrigaria a um
   * segundo formato depois — e o `.json` já gravado no escritório não se reescreve.
   *
   * A dimensão que agrupa sai das `columns`: repeti-la em toda linha de detalhe é escrever o mesmo
   * valor debaixo do cabeçalho que acabou de o dizer.
   */
  groupBy?: ReportGroupLevel[];
  orderBy?: QueryOrderBy[];
  limit?: number;
}

/** Agrupado, com subtotal por nível. */
export interface ReportSummaryShape {
  kind: 'summary';
  /** Níveis, do mais externo ao mais interno. Array desde o dia um. */
  groupBy: ReportGroupLevel[];
  /** Chaves de MEDIDA, na ordem. Array desde o dia um: duas medidas por célula é o caso comum. */
  values: string[];
  grandTotal?: boolean;
  limit?: number;
}

/** O pivô: linhas × colunas. */
export interface ReportMatrixShape {
  kind: 'matrix';
  rows: ReportGroupLevel[];
  columns: ReportGroupLevel[];
  values: string[];
  grandTotal?: boolean;
  /** Zero e vazio não são a mesma afirmação: um diz "houve e deu zero", o outro "não houve". */
  emptyCell?: 'blank' | 'zero';
}

export type ReportShape = ReportTabularShape | ReportSummaryShape | ReportMatrixShape;

export type ReportShapeKind = string;

export const REPORT_SHAPE_KINDS: readonly ReportShapeKind[] = ['tabular', 'summary', 'matrix'];

/**
 * Aberto de propósito: um ponto `reports.chart` futuro deixa uma extensão trazer o renderizador, e o
 * kind dela virá qualificado (`com.acme.charts/sankey`). Fechar agora custaria um major depois.
 */
export type ReportChartKind = string;

export const REPORT_CHART_KINDS: readonly ReportChartKind[] =
  ['bar', 'column', 'line', 'area', 'pie', 'donut'];

export interface ReportChart {
  kind: ReportChartKind;
  /** Dimensão do eixo categórico. Ausente = o primeiro nível de `rows`/`groupBy`. */
  category?: string;
  /** Medidas desenhadas. Ausente = todas as de `values`. */
  series?: string[];
  /** Quebra as séries por uma segunda dimensão — o `columns` do pivô virando legenda. */
  splitBy?: string;
  stacked?: boolean;
  height?: number;
}

export interface ReportFieldPresentation {
  label?: string;
  format?: ReportValueFormat;
  align?: 'start' | 'center' | 'end';
  width?: number;
  hidden?: boolean;
}

/** O filtro que o LEITOR preenche na tela. `value` nasce vazio; `default` semeia. */
export interface ReportPrompt {
  key: string;
  label?: string;
  path: string;
  op: QueryOperator;
  /**
   * Como ele escolhe. Ausente = herda o controle do campo apontado. `'period'` pede um PERÍODO
   * relativo (`REPORT_PERIODS`, ou `last-<n>-<unit>` / `previous-<n>-<unit>`) sobre um caminho de
   * data, e o servidor o converte num intervalo no fuso do escritório — `op` é ignorado, porque o
   * período já é a comparação.
   */
  control?: string;
  /**
   * Só com `control: 'period'`: os períodos que o seletor oferece, nesta ordem. Ausente = os
   * nomeados. Limita a TELA, não o servidor — o MCP e o `run-report` podem responder qualquer período.
   */
  periods?: string[];
  /**
   * Só com `control: 'period'`: o INÍCIO do período não recorta a leitura — só o fim (#126). As linhas de
   * antes entram, e cada medida escolhe a sua parte comparando com `bound: 'from'` (o saldo anterior) ou com
   * os dois limites (o movimento). Sem medida que as separe, o relatório soma do começo até o fim do período.
   */
  openStart?: boolean;
  /** Sem resposta, o relatório não roda: o servidor recusa, e a tela não deixa executar. */
  required?: boolean;
  /**
   * O valor usado quando o filtro NÃO é enviado (a chave ausente). Um filtro enviado vazio é uma
   * resposta — "sem restrição" — e não é substituído: é o que deixa o leitor limpar o padrão.
   */
  default?: InputMapping;
  /**
   * A resposta inicial é o container de trabalho escolhido na barra do topo (#120), quando o `path`
   * aponta a tela de container. É propriedade À PARTE, e não um `default`: o `default` já é tratado como
   * "o obrigatório está respondido" no passo, no agente e na tela — e com "Todos os meus" não há container
   * nenhum, então o relatório por raiz rodaria somando todas. Sem container escolhido, vale o `default`.
   */
  fromContainer?: boolean;
}

/** O tom de um realce. Tom, nunca cor: quem desenha é o tema, e o tema escuro tem o seu verde. */
export const REPORT_HIGHLIGHT_TONES = ['positive', 'warning', 'negative'] as const;

export type ReportHighlightTone = typeof REPORT_HIGHLIGHT_TONES[number];

export const REPORT_HIGHLIGHT_OPS = ['lt', 'lte', 'gt', 'gte', 'eq', 'neq'] as const;

export type ReportHighlightOp = typeof REPORT_HIGHLIGHT_OPS[number];

/**
 * A formatação CONDICIONAL de uma medida: a célula ganha um tom quando o valor atende à comparação.
 *
 * Mora em `presentation` porque removê-la deixa o relatório correto — o número é o mesmo, só deixa de
 * chamar a atenção. A primeira regra que casa vence, na ordem declarada.
 */
export interface ReportHighlight {
  /** Chave de uma medida. */
  measure: string;
  op: ReportHighlightOp;
  value: number;
  tone: ReportHighlightTone;
}

/** Uma chave de ordem do detalhe: a DIMENSÃO, nunca o caminho — o mesmo espaço de nomes de `columns`. */
export interface ReportDrillOrder {
  dimension: string;
  dir: QueryOrderBy['dir'];
}

/**
 * O detalhamento e as colunas dele.
 *
 * `columns` só aceita chave de DIMENSÃO, e é isso que mantém a propriedade em `presentation`: a
 * dimensão já é lida pela varredura e já tem a permissão cobrada de quem lê. Um campo qualquer da tela
 * ampliaria a leitura e, se atravessasse uma referência, cobraria a leitura de outra coleção — uma
 * propriedade de aparência mudando quem consegue ver o relatório (#5).
 */
export interface ReportDrillDown {
  enabled?: boolean;
  /** As colunas do detalhe, na ordem. A dimensão do recorte clicado sai sempre: ali o valor é um só. */
  columns?: string[];
  /**
   * A ordem dos registros do detalhe. Aplicada no SERVIDOR, antes do teto de registros: ordenar na
   * tela o que já foi cortado mostraria "os mais recentes" escolhidos entre quaisquer.
   */
  orderBy?: ReportDrillOrder[];
}

/**
 * A APARÊNCIA — e o limite dela.
 *
 * REGRA DA CAMADA: só pode conter propriedade cuja REMOÇÃO deixa um relatório correto. O que muda um
 * número mora em `dataset` ou em `shape`. Há teste mecânico, porque regra que só existe na prosa
 * erode: sem ele, esta camada vira um segundo Widget DSL em dois anos.
 */
export interface ReportPresentation {
  chart?: ReportChart;
  /** Aparência por chave de dimensão OU de medida — o espaço de nomes é um só. */
  fields?: Record<string, ReportFieldPresentation>;
  prompts?: ReportPrompt[];
  /** A formatação condicional, por medida. Ver `ReportHighlight`. */
  highlight?: ReportHighlight[];
  /**
   * O DETALHAMENTO: clicar num grupo ou numa célula abre os registros daquele recorte. Ligado por
   * padrão — ver o número sem poder ver de onde ele vem é a pergunta que todo leitor faz em seguida —,
   * e `enabled: false` o desliga para quem quer o relatório só como resumo.
   *
   * Objeto desde já, e não booleano: booleano que vira objeto é a quebra clássica, e um alvo de
   * detalhamento é a primeira coisa que este campo vai querer.
   */
  drillDown?: ReportDrillDown;
  /**
   * Os formatos que o leitor pode baixar. Ausente = todos; `false` esconde aquele botão (`pdf` é a
   * impressão do navegador). `fileName` é o nome-base do arquivo — o dia e a extensão vêm junto.
   */
  export?: { csv?: boolean; xlsx?: boolean; pdf?: boolean; fileName?: string };
}

export interface ReportAccess {
  /**
   * A permissão PRÓPRIA. Ela só RESTRINGE; NUNCA concede: ver o relatório exige esta permissão E a
   * leitura de cada coleção que ele toca. A alternativa transformaria cada relatório num vetor de
   * escalada de privilégio autorado por quem só tem `reports.manage` — e criar relatório é, de
   * propósito, um gesto barato.
   */
  permission?: string;
  /**
   * O relatório GERA a própria permissão ("Abrir", em Perfis) e vira uma PORTA (#33): avalizado por quem
   * lê o que ele toca, ele abre para quem tem só a permissão dele, sem a leitura das coleções. Só vale
   * para relatório do escritório. Ver `reportDoor.ts`.
   */
  restricted?: boolean;
  /** O que essa permissão passa a exigir. Mesma semântica aditiva de `access.requirement`. */
  requires?: string[];
}

/** PREVISTO no contrato, não executado na v1. Reservar o nome é o que torna a ida e volta sem perda. */
export interface ReportSchedule {
  cron?: string;
  timeZone?: string;
  delivery?: { kind: string; to?: string[]; format?: string }[];
  enabled?: boolean;
}

/**
 * A espinha é FIXA e legível por qualquer versão; a variação mora dentro de cada camada, onde a
 * recusa pode ser nomeada.
 *
 * Não é união discriminada na raiz — e essa é a decisão que governa todas as outras. O `WidgetSpec`
 * pode ser união porque é árvore composicional: descartar um nó deixa uma árvore válida. Um
 * relatório é uma AFIRMAÇÃO SOBRE UM NÚMERO, com raiz só: diante de uma `shape` desconhecida, um
 * kernel velho precisa conseguir ler `dataset` para dizer sobre o que o relatório é, em vez de
 * recusar uma caixa preta.
 */
export interface ReportSpec {
  v: number;
  dataset: ReportDataset;
  shape: ReportShape;
  presentation?: ReportPresentation;
  access?: ReportAccess;
  schedule?: ReportSchedule;
  /**
   * As capacidades que este relatório EXIGE de quem o executa. É DERIVADA por
   * `deriveReportRequires` e nunca escrita à mão — a mesma regra de "afirmação sobre o kernel num
   * documento gerado é DERIVADA, nunca prosa".
   *
   * O portão do pacote (`packageIssues`, e portanto o `build` da extensão e o `validate_plugin` do
   * MCP) reprova a OMISSÃO: um `requires` escrito à menos vale mais que a derivação em
   * `unsupportedReportCapabilities`, e seria o único jeito de o relatório rodar sem o recurso que
   * lhe falta em vez de ser recusado pelo nome dele.
   */
  requires?: string[];
}

const trimmed = (value: string | undefined): string => (value ?? '').trim();

/** A dimensão é calculada por expressão, e não lida de um caminho. */
export const isComputedDimension = (dimension: Pick<ReportDimension, 'expression'>): boolean =>
  (dimension.expression ?? '').trim() !== '';

/**
 * Todos os caminhos que o relatório LÊ. Alimenta `projections`, e portanto o plano de hidratação —
 * um caminho que falte aqui chega ao agregador como `undefined`, e vira um grupo vazio silencioso.
 */
export const reportPaths = (spec: ReportSpec): string[] => {
  const paths = new Set<string>();
  const add = (path: string | undefined): void => {
    const value = trimmed(path);
    if (value) paths.add(value);
  };

  for (const predicate of spec.dataset.where ?? []) add(predicate.path);
  // O que a EXPRESSÃO lê é dado que o relatório lê: sem entrar aqui, o caminho não é hidratado (e
  // chega ao avaliador como ausente) nem a coleção que ele atravessa é cobrada de quem lê.
  for (const path of extractFieldExpressionPaths(spec.dataset.includeWhen)) add(path);
  for (const dimension of spec.dataset.dimensions ?? []) {
    if (isComputedDimension(dimension)) {
      for (const path of extractFieldExpressionPaths(dimension.expression)) add(path);
    } else {
      add(dimension.path);
    }
  }

  for (const measure of spec.dataset.measures ?? []) {
    if (!isAggregateMeasure(measure)) continue;
    add(measure.path);
    for (const predicate of measure.filter ?? []) add(predicate.path);
  }

  if (spec.shape.kind === 'tabular') {
    for (const order of spec.shape.orderBy ?? []) add(order.path);
  }
  for (const prompt of spec.presentation?.prompts ?? []) add(prompt.path);

  return [...paths];
};

/**
 * Deriva o `QuerySpec` que traz as linhas. Um executor só, um validador só — acrescentar `groupBy` e
 * `measures` ao próprio `QuerySpec` obrigaria cada um dos consumidores dele a responder "e se vier
 * preenchido e eu ignorar?", e a resposta seria um resultado silenciosamente errado.
 *
 * O `limit` É o orçamento de varredura: quem corta o resultado é a agregação, não a consulta. Cortar
 * antes de agregar somaria as primeiras cem linhas e chamaria isso de total.
 */
export const buildReportQuery = (spec: ReportSpec, scanCeiling: number): QuerySpec => {
  const asked = spec.dataset.scanLimit;
  const scan = Number.isFinite(asked) && (asked ?? 0) > 0
    ? Math.min(asked as number, scanCeiling)
    : scanCeiling;

  return {
    table: spec.dataset.table,
    where: spec.dataset.where ?? [],
    orderBy: spec.shape.kind === 'tabular' ? spec.shape.orderBy : undefined,
    limit: scan,
    projections: reportPaths(spec),
  };
};

/**
 * Toda coleção que o relatório TOCA: a fonte, mais o destino de cada hop de FK. É a lista que o RBAC
 * cobra, e é DERIVADA — uma extensão não consegue esconder um hop declarando de menos.
 *
 * Os hops são colhidos mesmo de um caminho que não resolve: a lista de permissões a cobrar nunca
 * pode ser MENOR que a realidade, e um spec inválido é recusado antes de executar de qualquer forma.
 */
export const reportSourceCollections = (spec: ReportSpec, ctx: SchemaContext): string[] => {
  const resolved = resolveQueryTable(spec.dataset.table, ctx);
  if (!resolved) return [];

  const collections = new Set<string>([resolved.physicalCollection]);
  for (const path of reportPaths(spec)) {
    const resolution = resolvePath(ctx, resolved.root, parsePath(path));
    for (const hop of resolution.hops) collections.add(hop.targetCollection);
  }

  // O relacionado é LIDO — os pedidos de cada cliente —, então a leitura dele é cobrada como a da fonte.
  // Sem isto, "clientes sem pedido" contaria pedidos de quem não pode ver pedido nenhum.
  for (const related of spec.dataset.related ?? []) {
    const table = resolveQueryTable(related.table, ctx);
    if (!table) continue;
    collections.add(table.physicalCollection);
    const relatedPaths = [
      related.via,
      ...(related.where ?? []).map((predicate) => predicate.path),
      ...extractFieldExpressionPaths(related.includeWhen),
    ];
    for (const path of relatedPaths) {
      for (const hop of resolvePath(ctx, table.root, parsePath(path)).hops) collections.add(hop.targetCollection);
    }
  }

  return [...collections];
};

/**
 * TODA permissão que ver o relatório exige: a PRÓPRIA (`access.permission`), quando declarada, mais a
 * leitura de cada coleção que ele toca.
 *
 * A própria só RESTRINGE — o guia de autoria promete isso, e nenhum dos quatro lugares que decidem
 * "este relatório é para você?" a cobrava: a callable, o gateway de agente, a lista de Relatórios e o
 * ⌘K montavam cada um a lista de coleções à mão, e a permissão própria não estava em nenhuma das
 * quatro. Uma lista só é o que impede a quinta de nascer sem ela.
 */
export const reportRequiredPermissions = (spec: ReportSpec, ctx: SchemaContext): string[] => {
  const own = spec.access?.permission?.trim();
  return [
    ...(own ? [own] : []),
    ...reportSourceCollections(spec, ctx).map((collection) => collectionPermissionId(collection, 'read')),
  ];
};

/**
 * A chave da coluna do TÍTULO no detalhe — reservada, como a do "Outros", para não colidir com a chave
 * de uma dimensão declarada.
 */
export const REPORT_DRILL_TITLE_KEY = '\u001etitle';

/**
 * Uma coluna do detalhe: o título do registro, uma dimensão, ou o campo que uma medida agrega, lido
 * registro a registro. O título é lido como uma dimensão sobre o campo-título — é o que deixa a célula
 * dele passar pela mesma tradução de opção e de referência das outras.
 */
export type ReportDrillColumn =
  | { kind: 'title'; key: string; dimension: ReportDimension }
  | { kind: 'dimension'; key: string; dimension: ReportDimension }
  | { kind: 'measure'; key: string; path: string; measure: ReportAggregateMeasure };

/**
 * As operações cujo valor POR REGISTRO tem a unidade do total — a parcela da soma, o valor de que se
 * tirou a média. A contagem fica de fora: o caminho dela é o que se conta, não o que se mostra.
 */
const DRILL_MEASURE_OPS: readonly NumericAggregationOp[] = ['sum', 'avg', 'min', 'max'];

/**
 * As colunas do detalhe do recorte clicado (#5).
 *
 * `fixed` é o caminho clicado. A dimensão dele SAI, porque ali o valor é um só — e era isso que fazia o
 * detalhe de um resumo de um nível ter uma coluna que repetia o nome do grupo em toda linha. Fica quando
 * o valor mostrado NÃO é constante: no "Outros" do Top N, que junta vários, e numa dimensão com faixas,
 * em que a célula mostra o valor cru (os dias de atraso) e não a faixa clicada.
 *
 * Sem `columns` declarado, o padrão são as outras dimensões mais o campo de cada medida mostrada — as
 * parcelas que compõem o número clicado. Tudo isso já está em `reportPaths`: nenhuma coluna aqui amplia
 * a leitura nem a permissão cobrada.
 *
 * À frente de todas, declaradas ou não, vem o TÍTULO do registro (`titleFieldKey`, o campo-título da
 * tela da fonte): o detalhe é uma lista de registros, e sem ele um resumo de um nível só com contagem
 * listava a dimensão clicada repetida — `cat`, `cat` — em vez dos registros (#114). É campo da PRÓPRIA
 * fonte, que o registro do detalhe já traz inteiro: não atravessa referência, e por isso não muda
 * `reportPaths` nem quem consegue ver o relatório — a razão por que o "título + `showInList`" da #5 foi
 * recusado. O título fica de fora quando uma coluna já o mostra, ou quando é a dimensão clicada (seria o
 * mesmo em toda linha).
 *
 * Sem título e sem nada que sobre, volta às dimensões inteiras: um detalhe sem coluna nenhuma
 * esconderia os registros que ele existe para mostrar.
 */
export const reportDrillColumns = (
  spec: ReportSpec,
  fixed: readonly { dimension: string; key: string }[],
  titleFieldKey = '',
): ReportDrillColumn[] => {
  const dimensions = spec.dataset.dimensions ?? [];
  const byKey = new Map(dimensions.map((dimension) => [dimension.key, dimension]));
  const constant = new Set(fixed
    .filter((entry) => entry.key !== REPORT_OTHERS_KEY && (byKey.get(entry.dimension)?.buckets ?? []).length === 0)
    .map((entry) => entry.dimension));
  const asColumn = (dimension: ReportDimension): ReportDrillColumn => ({ kind: 'dimension', key: dimension.key, dimension });

  const declared = spec.presentation?.drillDown?.columns;
  const chosen = Array.isArray(declared) && declared.length > 0
    ? [...new Set(declared)]
      .map((key) => byKey.get(key))
      .filter((dimension): dimension is ReportDimension => dimension !== undefined && !constant.has(dimension.key))
      .map(asColumn)
    : defaultDrillColumns(spec, dimensions.filter((dimension) => !constant.has(dimension.key)));

  const title = drillTitleColumn(titleFieldKey, dimensions.filter((dimension) =>
    constant.has(dimension.key) || chosen.some((column) => column.key === dimension.key)));
  if (title) return [title, ...chosen];
  return chosen.length > 0 ? chosen : dimensions.map(asColumn);
};

/** A coluna do título, salvo quando uma das dimensões dadas — mostradas ou clicadas — já lê o campo dele. */
const drillTitleColumn = (titleFieldKey: string, covered: ReportDimension[]): ReportDrillColumn | null => {
  const path = titleFieldKey.trim();
  if (path === '') return null;
  if (covered.some((dimension) => !isComputedDimension(dimension) && trimmed(dimension.path) === path)) return null;
  return { kind: 'title', key: REPORT_DRILL_TITLE_KEY, dimension: { key: REPORT_DRILL_TITLE_KEY, path } };
};

const defaultDrillColumns = (spec: ReportSpec, dimensions: ReportDimension[]): ReportDrillColumn[] => {
  const columns: ReportDrillColumn[] = dimensions.map((dimension) => ({ kind: 'dimension', key: dimension.key, dimension }));
  const shownPaths = new Set(dimensions.filter((dimension) => !isComputedDimension(dimension)).map((dimension) => dimension.path));
  const measures = new Map((spec.dataset.measures ?? []).map((measure) => [measure.key, measure]));

  for (const key of spec.shape.kind === 'tabular' ? [] : spec.shape.values) {
    const measure = measures.get(key);
    // A medida FILTRADA fica de fora: o registro que o filtro dela descartou mostraria um valor que o
    // número clicado não somou.
    if (!measure || !isAggregateMeasure(measure) || !measure.path || (measure.filter ?? []).length > 0) continue;
    if (!DRILL_MEASURE_OPS.includes(measure.op) || shownPaths.has(measure.path)) continue;
    shownPaths.add(measure.path);
    columns.push({ kind: 'measure', key: measure.key, path: measure.path, measure });
  }
  return columns;
};

/** O detalhamento vale para este relatório? Ligado salvo quando o spec o desliga explicitamente. */
export const reportDrillEnabled = (spec: ReportSpec): boolean =>
  // A linha da série é uma FOTO, e a do rollup um GRUPO — nenhuma das duas é registro, e não há o que
  // abrir atrás dela. O rollup é reconhecido também pela tabela sintética: o servidor detalha a VISTA.
  spec.dataset.kind !== REPORT_SNAPSHOT_DATASET_KIND
  && spec.dataset.kind !== REPORT_ROLLUP_DATASET_KIND
  && !String(spec.dataset.table ?? '').startsWith(`${REPORT_ROLLUP_DATASET_KIND}:`)
  && spec.presentation?.drillDown?.enabled !== false;
