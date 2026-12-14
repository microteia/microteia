// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/document/documentTemplate.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/document/documentTemplate.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { Contribution, QualifiedContribution } from '../plugin/contribution';
import type { ExtensionPointDefinition } from '../plugin/extensionPoint';
import type { TemplateIssue } from './templateGrammar';
import {
  GRAMMAR_ISSUES,
  TEMPLATE_PAGE_NUMBER,
  TEMPLATE_PAGE_VARIABLES,
  parseTemplate,
  templateMentions,
} from './templateGrammar';
import { contentFingerprint } from '../contentFingerprint';
import type { DocumentDestination } from './documentDownloads';
import { DOWNLOAD_RETENTION_MAX_DAYS, isDocumentDestination, isRetentionDays } from './documentDownloads';
import type { WorkflowParameter, WorkflowParameterType } from '../../entities/Workflow';
import type { QueryOperator, QueryOrderBy } from '../querySpec';
import { QUERY_OPERATORS, QUERY_OPERATORS_WITHOUT_VALUE } from '../querySpec';

/**
 * O modelo de documento — procuração, contrato, recibo, notificação — como DADO.
 *
 * A mesma forma viaja nos dois lugares de onde um modelo vem: na contribuição `document.template` de
 * um pacote e no documento `tenants/{t}/documentTemplates/{id}` que o escritório grava. Não há
 * conversão entre um e outro, e é isso que faz "personalizar o modelo da extensão" ser copiar, e
 * "voltar ao modelo da extensão" ser apagar a cópia.
 */

/**
 * `text` é o arquivo de LEIAUTE FIXO — linhas delimitadas ou de largura fixa, XML — que integrações
 * pedem (arquivo fiscal, remessa bancária, EDI). A mesma gramática dos outros, sem nenhuma marcação
 * interpretada: o valor mesclado é escrito como está, e o arquivo sai como foi escrito (#47).
 */
export type DocumentTemplateFormat = 'markdown' | 'docx' | 'text';

export type DocumentOutputFormat = 'pdf' | 'docx' | 'txt' | 'xml';

/**
 * A codificação do arquivo `text`. Programas oficiais costumam exigir Latin-1; ausente = UTF-8. O
 * caractere que Latin-1 não representa sai como `?` — escrever o byte baixo dele daria outro caractere
 * em silêncio.
 */
export type DocumentTextEncoding = 'utf8' | 'latin1';

export const DOCUMENT_TEXT_ENCODINGS: readonly DocumentTextEncoding[] = ['utf8', 'latin1'];

/** A quebra de linha do arquivo `text`. Ausente = `lf`; programas de Windows costumam exigir `crlf`. */
export type DocumentLineEnding = 'lf' | 'crlf';

export const DOCUMENT_LINE_ENDINGS: readonly DocumentLineEnding[] = ['lf', 'crlf'];

/**
 * De onde vêm os dados que o modelo mescla.
 *
 * - `record`: um registro da tela do modelo, lido e hidratado pelos caminhos que o texto usa.
 * - `payload`: um objeto entregue por quem gera — uma automação, um agente — e conferido contra os
 *   `parameters` que o modelo declara. Não há tela, nem registro, nem aba Documentos: o arquivo vai
 *   para Downloads.
 *
 * O registro é o payload depois de um passo a mais: a hidratação. A gramática, o avaliador e o
 * renderizador não sabem de qual dos dois o escopo veio.
 */
export type DocumentTemplateSource = 'record' | 'payload';

export const DOCUMENT_TEMPLATE_SOURCES: readonly DocumentTemplateSource[] = ['record', 'payload'];

/** O teto do payload, em bytes de JSON. Mais que isso não é um documento, é uma carga de dados. */
export const DOCUMENT_PAYLOAD_MAX_BYTES = 256 * 1024;

export const DOCUMENT_TEMPLATE_FORMATS: readonly DocumentTemplateFormat[] = ['markdown', 'docx', 'text'];

export const DOCUMENT_OUTPUT_FORMATS: readonly DocumentOutputFormat[] = ['pdf', 'docx', 'txt', 'xml'];

/**
 * O que cada formato de modelo sabe produzir.
 *
 * DOCX → PDF não está aqui, e é decisão: converter um Word exige um motor de escritório
 * (LibreOffice), que não cabe numa Cloud Function. Oferecer a combinação e falhar ao gerar seria
 * pior que não oferecê-la — a validação recusa na AUTORIA.
 */
export const DOCUMENT_OUTPUTS_BY_FORMAT: Record<DocumentTemplateFormat, readonly DocumentOutputFormat[]> = {
  markdown: ['pdf', 'docx'],
  docx: ['docx'],
  text: ['txt', 'xml'],
};

/**
 * Uma lista de registros FILHOS para os laços — `{{#each parcelas}}`. O vocabulário é o do campo
 * agregado (`from`, `via`), porque é a mesma pergunta: os registros de outra tela cujo vínculo aponta
 * para este.
 */
export interface DocumentTemplateDataset {
  /** O nome pelo qual o modelo lê a lista. Identificador de expressão. */
  name: string;
  /** A tela (chave) dos filhos. */
  from: string;
  /** A tela dos filhos pelo `sourceId`, quando é de um pacote — vence `from`, como `screenSourceId`. */
  fromSourceId?: string;
  /**
   * O campo de referência, no filho, que aponta para o registro do documento — o atalho de
   * `{ path: via, op: 'eq', value: { field: 'id' } }`. Opcional quando `where` tem uma âncora.
   */
  via?: string;
  /**
   * As condições dos itens (#134), todas verdadeiras ao mesmo tempo. O valor de cada uma é um campo do
   * registro do documento (`{ field }`) ou um valor fixo (`{ literal }`), como no `optionsFilter`.
   */
  where?: DocumentDatasetPredicate[];
  /**
   * A ordem dos itens. Em texto, uma chave só, no sentido de `direction`; em lista, `{ path, dir }`
   * como o `aggregation.orderBy` — a primeira chave decide, as seguintes desempatam. As duas formas
   * terminam no mesmo desempate fixo do `latest` (ver `datasetOrder`).
   */
  orderBy?: string | QueryOrderBy[];
  /** O sentido do `orderBy` em TEXTO. Com a lista, cada chave traz o seu `dir`. */
  direction?: 'asc' | 'desc';
  /**
   * Quantos itens a lista traz. Até `DOCUMENT_DATASET_MAX_ROWS`, uma consulta só. Acima disso, num
   * modelo `markdown`, é a LISTA LONGA (#129): lida por inteiro, em páginas, até
   * `DOCUMENT_PDF_DATASET_MAX_ROWS`, recusada acima, e o modelo passa a produzir só PDF.
   */
  limit?: number;
}

export type DocumentDatasetLiteral = string | number | boolean | Array<string | number | boolean>;

/** De onde vem o valor comparado: um campo do registro do documento, ou um valor fixo. */
export type DocumentDatasetValue = { field: string } | { literal: DocumentDatasetLiteral };

export interface DocumentDatasetPredicate {
  /** Um campo da tela dos filhos — ou, depois de uma referência simples, do registro apontado. */
  path: string;
  op: QueryOperator;
  /** Ausente só em `exists`. */
  value?: DocumentDatasetValue;
}

export interface DocumentTemplateSpec {
  /** O endereço do modelo. É por ele que o modelo do escritório substitui o do pacote. */
  key: string;
  title: string;
  description?: string;
  /** Ausente = `record`, o comportamento de antes do campo. */
  source?: DocumentTemplateSource;
  /**
   * A tela cujos registros o modelo descreve (a chave dela). Os caminhos partem dela. Num modelo
   * `payload` fica vazia: os caminhos partem do payload.
   */
  collection: string;
  /**
   * A tela de um PACOTE, pelo `sourceId` — vence `collection`. A chave de uma tela de pacote pode
   * ganhar sufixo na instalação (`contratos_2`); o `sourceId` não muda, e é por ele que a aba de
   * registro também endereça a tela. Um modelo cuja tela não está instalada não é oferecido.
   */
  screenSourceId?: string;
  format: DocumentTemplateFormat;
  /** O texto do modelo, quando `format` é `markdown` ou `text`. */
  body?: string;
  /** A codificação do arquivo, só em `text`. Ver `DocumentTextEncoding`. */
  encoding?: DocumentTextEncoding;
  /** A quebra de linha do arquivo, só em `text`. Ver `DocumentLineEnding`. */
  lineEnding?: DocumentLineEnding;
  /** O arquivo `.docx` em base64, quando `format` é `docx`. */
  content?: string;
  /** Ausente = tudo o que o formato sabe produzir. */
  outputs?: DocumentOutputFormat[];
  /** Nome do arquivo gerado, na mesma gramática (`Procuração - {{name}}`). Sem extensão. */
  fileName?: string;
  /**
   * O rodapé de toda página do PDF, na mesma gramática, em texto puro. É ali que
   * `{{__pageNumber}}` existe; `{{__pageCount}}` vale também no corpo. Só no `markdown`, e o modelo
   * que o declara produz só PDF — o Word desenha o próprio rodapé, e o texto não tem páginas.
   */
  footer?: string;
  /** Chave de `documentTypes` com que o arquivo é anexado. */
  documentType?: string;
  datasets?: DocumentTemplateDataset[];
  /**
   * Para onde o arquivo vai quando quem gera não diz. Ausente = `record`, o comportamento de antes
   * do campo. É só o PADRÃO: o gesto, o passo e o agente podem pedir o outro destino.
   */
  destination?: DocumentDestination;
  /**
   * O contrato do payload, quando `source` é `payload`: os mesmos parâmetros das automações — com
   * `Object` + `fields` para o aninhado, `list` para as coleções, `required` e `rules`. Um
   * `EntityReference` é hidratado como o campo de referência de um registro: o payload traz o id, e
   * `{{cliente.nome}}` lê o registro apontado. Sem parâmetros, qualquer objeto é aceito como vem.
   */
  parameters?: WorkflowParameter[];
  /** Um payload de exemplo — o que a pré-visualização mescla quando ninguém entrega um. */
  sample?: Record<string, unknown>;
  /**
   * Quantos dias o arquivo fica em Downloads (`0` = não expira). Ausente = o que o escritório
   * configurou. Não vale para `record`: o anexo do registro é permanente.
   */
  retentionDays?: number;
}

/** O modelo como o ESCRITÓRIO o grava. `enabled: false` desliga a chave — inclusive a de um pacote. */
export interface DocumentTemplate extends DocumentTemplateSpec {
  id: string;
  enabled?: boolean;
  /**
   * A impressão digital (`documentTemplateFingerprint`) do modelo da EXTENSÃO de que esta cópia saiu.
   * Só existe na cópia personalizada; é ela que deixa a tela perceber que a extensão trocou o
   * original depois da personalização. Ausente numa cópia anterior a este campo: não se sabe.
   */
  basedOn?: string;
  updatedAt?: Date | null;
  updatedBy?: string | null;
}

export type DocumentTemplateOrigin = 'tenant' | 'plugin';

/**
 * O modelo que VALE para uma chave, com quem responde por ele. Aqui `collection` e `datasets[].from`
 * já são a coleção FÍSICA (ver `resolveDocumentTemplates`).
 */
export interface ResolvedDocumentTemplate extends DocumentTemplateSpec {
  origin: DocumentTemplateOrigin;
  /** O pacote que declara a chave — presente também quando o escritório a sobrepôs. */
  pluginId?: string;
  /** O id do documento do escritório, quando é dele. */
  id?: string;
  /** O escritório substitui um modelo de pacote de mesma chave. */
  overridesPlugin?: boolean;
}

export const DOCUMENT_TEMPLATES_COLLECTION = 'documentTemplates';

/** O kernel que entende `document.template`. Um pacote que o contribui declara `kernel: '^<esta>'`. */
export const DOCUMENT_TEMPLATE_SINCE_KERNEL = '2.36.0';

/**
 * O kernel que entende o `orderBy` de um dataset em LISTA. Um anterior lê a lista como se fosse o nome
 * de um campo e a geração falha — por isso o pacote que a usa declara `kernel` a partir desta, e o
 * kernel antigo recusa a instalação pelo intervalo.
 */
export const DOCUMENT_DATASET_ORDER_LIST_SINCE_KERNEL = '2.58.0';

/**
 * O kernel que entende `format: 'text'` (e `encoding`, `lineEnding`). Um anterior recusaria o formato
 * ao gerar, no escritório do cliente — por isso o pacote que o usa declara `kernel` a partir desta.
 */
export const DOCUMENT_TEXT_SINCE_KERNEL = '2.151.0';

/**
 * O kernel que entende `where` num dataset (#134) e o dataset sem `via`. Um anterior ignora as condições
 * e lê TODOS os filhos — ou, sem `via`, recusa a lista —, e por isso o pacote que os usa declara `kernel`
 * a partir desta.
 */
export const DOCUMENT_DATASET_WHERE_SINCE_KERNEL = '2.174.0';

/**
 * O kernel que ancora a lista ATRAVÉS de uma referência (#134, fase 2): `entry.company`, as linhas dos
 * lançamentos da empresa. Lê os pais primeiro e os filhos deles depois. Um anterior recusa a lista por
 * falta de âncora (`template.dataset.anchor.missing`) — por isso o pacote declara `kernel` a partir desta.
 */
export const DOCUMENT_DATASET_PARENT_ANCHOR_SINCE_KERNEL = '2.176.0';

/**
 * O kernel que leva ao banco a faixa de datas ao lado das igualdades quando uma extensão instalada declara
 * o índice composto delas (#147). Não é exigência do pacote: um anterior dá a mesma lista, só lendo o
 * histórico inteiro da âncora — e recusando acima do teto. O guia cita o número para quem depende dele.
 */
export const DOCUMENT_DATASET_INDEXED_RANGE_SINCE_KERNEL = '2.177.0';

/**
 * Quantos registros uma lista com condições pode LER para achar os seus itens (#134). Só a igualdade
 * desce ao banco — uma faixa ao lado dela pediria índice composto, que tela não declara —, então a
 * leitura cresce com o histórico do vínculo, e não com o período pedido. O teto torna isso visível:
 * acima dele o documento é recusado, nunca gerado com parte da lista.
 */
export const DOCUMENT_DATASET_MAX_SCAN = 50_000;

/**
 * O teto de itens de uma lista filha (`datasets`) num documento: o mesmo de "Buscar Registros". Uma
 * lista de parcelas que passe disso, num contrato ou num recibo, é um relatório, não um documento.
 */
export const DOCUMENT_DATASET_MAX_ROWS = 100;

/**
 * O teto no arquivo de LEIAUTE FIXO (#47, fase 2), lido em páginas. Ali a lista longa é a regra — um
 * arquivo fiscal tem uma linha por nota do mês, uma remessa bancária uma por título —, e um arquivo
 * cortado em silêncio é pior que nenhum: o programa oficial aceita o que chegou e o resto some. Por
 * isso, acima do teto o documento é RECUSADO, nunca gerado pela metade.
 */
export const DOCUMENT_TEXT_DATASET_MAX_ROWS = 10_000;

/**
 * O kernel que lê as listas do modelo `text` em páginas. Um anterior entende o formato, mas corta cada
 * lista em `DOCUMENT_DATASET_MAX_ROWS` sem avisar — o pacote cujo modelo de texto tem `datasets`
 * declara `kernel` a partir desta.
 */
export const DOCUMENT_TEXT_PAGED_SINCE_KERNEL = '2.152.0';

/**
 * Quanto a geração e a prévia de um documento podem levar, em segundos. Mora no domínio porque são DUAS
 * pontas: a callable no backend e o `httpsCallable` no navegador, que desiste aos 70 s se ninguém
 * disser outro número — e a lista longa do arquivo de leiaute passa disso.
 */
export const DOCUMENT_RENDER_TIMEOUT_SECONDS = 300;

/**
 * O teto da LISTA LONGA de um modelo `markdown` (#129) — o livro com termo de abertura e de
 * encerramento, o inventário anual. É o mesmo número do leiaute fixo, mas não a mesma decisão: aqui
 * quem limita é a memória da paginação do PDF (10.000 linhas de tabela chegaram a ~400 MB medidos), e
 * por isso a geração roda com 1 GiB. Acima dele o documento é recusado, nunca cortado.
 */
export const DOCUMENT_PDF_DATASET_MAX_ROWS = 10_000;

/**
 * O kernel que lê a lista longa de um modelo `markdown`. Um anterior aceita o `limit` acima de 100 e o
 * corta em 100 sem avisar — o pacote que a usa declara `kernel` a partir desta, e o antigo recusa a
 * instalação pelo intervalo.
 */
export const DOCUMENT_LONG_LIST_SINCE_KERNEL = '2.169.0';

/**
 * A lista é LONGA quando o `limit` pede mais do que uma consulta traz. É o `limit` que liga a leitura
 * em páginas, e não o formato: ler inteira toda lista de todo modelo Markdown buscaria todas as
 * parcelas de um contrato para mostrar as cinco últimas — e recusaria o contrato acima do teto.
 */
export const isLongListDataset = (dataset: Pick<DocumentTemplateDataset, 'limit'> | null | undefined): boolean =>
  typeof dataset?.limit === 'number' && dataset.limit > DOCUMENT_DATASET_MAX_ROWS;

/**
 * O kernel que pagina o PDF com rodapé e total de páginas (#129, fase 2). Um anterior ignora o
 * `footer` e escreve `{{__pageCount}}` vazio — o termo de encerramento sairia sem o número que o
 * torna válido —, e por isso o pacote que os usa declara `kernel` a partir desta.
 */
export const DOCUMENT_PAGE_LAYOUT_SINCE_KERNEL = '2.170.0';

/** Quais marcas de paginação o CORPO do modelo lê. */
export const bodyPageMarkers = (spec: Pick<Partial<DocumentTemplateSpec>, 'body'>): Set<string> =>
  typeof spec.body === 'string' ? templateMentions(spec.body, TEMPLATE_PAGE_VARIABLES) : new Set();

/**
 * O modelo `markdown` depende da PAGINAÇÃO do PDF: tem rodapé ou conta as próprias páginas no corpo.
 * O DOCX não sabe quantas páginas terá — quem pagina é o Word, ao abrir —, e por isso o modelo só
 * produz PDF.
 */
export const usesPageLayout = (spec: Pick<Partial<DocumentTemplateSpec>, 'format' | 'body' | 'footer'>): boolean =>
  spec.format === 'markdown'
  && ((typeof spec.footer === 'string' && spec.footer.trim() !== '') || bodyPageMarkers(spec).size > 0);

/** O modelo `markdown` tem ao menos uma lista longa — e por isso só produz PDF. */
export const hasLongList = (spec: Pick<Partial<DocumentTemplateSpec>, 'format' | 'datasets'>): boolean =>
  spec.format === 'markdown' && (spec.datasets ?? []).some(isLongListDataset);

/**
 * Quantos itens uma lista do modelo pode trazer, pelo formato dele e, no Markdown, pelo `limit` da
 * própria lista. Acima de `DOCUMENT_DATASET_MAX_ROWS` a lista é lida em páginas e recusada acima do teto.
 */
export const datasetRowCeiling = (
  spec: Pick<DocumentTemplateSpec, 'format'>,
  dataset?: Pick<DocumentTemplateDataset, 'limit'>,
): number => {
  if (spec.format === 'text') return DOCUMENT_TEXT_DATASET_MAX_ROWS;
  if (spec.format === 'markdown' && isLongListDataset(dataset)) return DOCUMENT_PDF_DATASET_MAX_ROWS;
  return DOCUMENT_DATASET_MAX_ROWS;
};

/** O kernel que entende `source: 'payload'`, `parameters` e `sample`. Um anterior descarta o modelo sem tela. */
export const DOCUMENT_PAYLOAD_SINCE_KERNEL = '2.48.0';

/**
 * O kernel que entende `belongsTo` no passo "Gerar documento": anexar o arquivo de um modelo de dados
 * ao registro que um parâmetro dele aponta. Um anterior ignora o input e recusa o destino `record`.
 */
export const DOCUMENT_BELONGS_TO_SINCE_KERNEL = '2.49.0';

/**
 * O teto do arquivo `.docx`. O modelo é guardado num documento do Firestore (limite de 1 MiB) e
 * viaja num pacote (teto de 800 KB): 512 KB decodificados são ~683 KB de base64, e cabem nos dois.
 * Um modelo maior que isso quase sempre carrega imagens que deveriam estar comprimidas.
 */
export const DOCUMENT_TEMPLATE_MAX_BYTES = 512 * 1024;

export const DOCUMENT_TEMPLATE_KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

export const DOCUMENT_TEMPLATE_KEY_MAX_LENGTH = 60;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const ORDER_DIRECTIONS: readonly QueryOrderBy['dir'][] = ['asc', 'desc'];

/**
 * A ordem do dataset como LISTA, qualquer que seja a forma declarada: o texto vira uma chave no
 * sentido de `direction` (crescente quando ausente). Sem ordem, lista vazia — e a geração não ordena.
 */
export const datasetOrder = (dataset: Pick<DocumentTemplateDataset, 'orderBy' | 'direction'>): QueryOrderBy[] => {
  const { orderBy } = dataset;
  if (typeof orderBy === 'string') {
    const path = orderBy.trim();
    return path ? [{ path, dir: dataset.direction === 'desc' ? 'desc' : 'asc' }] : [];
  }
  if (!Array.isArray(orderBy)) return [];
  return orderBy.map((order) => ({ path: String(order?.path ?? '').trim(), dir: order?.dir }));
};

/** O dataset usa o que só existe a partir de `DOCUMENT_DATASET_WHERE_SINCE_KERNEL`: condições, ou nenhum `via`. */
export const usesDatasetWhere = (dataset: Pick<DocumentTemplateDataset, 'via' | 'where'> | null | undefined): boolean =>
  !!dataset && ((Array.isArray(dataset.where) && dataset.where.length > 0) || !dataset.via?.trim());

/** As condições inteiras do dataset, com o `via` escrito como a condição que ele abrevia, à frente. */
export const datasetPredicates = (dataset: Pick<DocumentTemplateDataset, 'via' | 'where'>): DocumentDatasetPredicate[] => [
  ...(dataset.via?.trim() ? [{ path: dataset.via.trim(), op: 'eq' as const, value: { field: 'id' } }] : []),
  ...(Array.isArray(dataset.where) ? dataset.where : []),
];

const isLiteralScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

const isDatasetValue = (value: unknown): value is DocumentDatasetValue => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 1) return false;
  if ('field' in value) return typeof value.field === 'string' && value.field.trim() !== '';
  if (!('literal' in value)) return false;
  const literal = (value as { literal: unknown }).literal;
  return isLiteralScalar(literal) || (Array.isArray(literal) && literal.length > 0 && literal.every(isLiteralScalar));
};

const isSingleValueEq = (predicate: DocumentDatasetPredicate): boolean =>
  predicate.op === 'eq'
  && typeof predicate.path === 'string'
  && predicate.path.trim() !== ''
  && isDatasetValue(predicate.value)
  && !('literal' in predicate.value && Array.isArray(predicate.value.literal));

/**
 * A ÂNCORA: uma igualdade sobre um campo do próprio filho. É ela que desce ao banco e limita o que se
 * lê; sem nenhuma, a lista leria a tela inteira para achar os seus itens.
 */
export const isDatasetAnchor = (predicate: DocumentDatasetPredicate): boolean =>
  isSingleValueEq(predicate) && !predicate.path.includes('.');

/**
 * A âncora através de UMA referência (#134, fase 2): a igualdade sobre um campo do registro que o filho
 * aponta — `entry.company`. Os pais que atendem são lidos primeiro, e os filhos deles por `in`. Aqui
 * só a forma (dois nomes); que o primeiro é uma referência simples, a geração confere com o esquema.
 */
export const isDatasetParentAnchor = (predicate: DocumentDatasetPredicate): boolean => {
  if (!isSingleValueEq(predicate)) return false;
  const segments = predicate.path.trim().split('.');
  return segments.length === 2 && segments.every(Boolean);
};

/** A lista se ancora só pelo pai: sem igualdade própria, com uma através da referência. */
export const usesDatasetParentAnchor = (dataset: Pick<DocumentTemplateDataset, 'via' | 'where'> | null | undefined): boolean => {
  if (!dataset) return false;
  const predicates = datasetPredicates(dataset);
  return !predicates.some(isDatasetAnchor) && predicates.some(isDatasetParentAnchor);
};

/**
 * A FORMA das condições: caminho, operador e valor de cada uma, e a âncora. Os caminhos e os campos não
 * são conferidos aqui — a geração, que tem o esquema, os confere.
 */
export const datasetWhereIssues = (
  dataset: Pick<DocumentTemplateDataset, 'name' | 'via' | 'where'>,
  field: string,
): DocumentTemplateIssue[] => {
  const name = String(dataset.name ?? '');
  const issues: DocumentTemplateIssue[] = [];
  if (dataset.where !== undefined && !Array.isArray(dataset.where)) {
    return [{ field, error: '@core.documents/template.dataset.where.invalid', errorParams: { name, position: '1' } }];
  }
  (dataset.where ?? []).forEach((predicate, index) => {
    const op = predicate?.op;
    const valid = typeof predicate?.path === 'string'
      && predicate.path.trim() !== ''
      && QUERY_OPERATORS.includes(op)
      && (QUERY_OPERATORS_WITHOUT_VALUE.includes(op)
        ? predicate.value === undefined
        : isDatasetValue(predicate.value)
          && (op !== 'in' || !('literal' in predicate.value) || Array.isArray(predicate.value.literal)));
    if (!valid) {
      issues.push({ field, error: '@core.documents/template.dataset.where.invalid', errorParams: { name, position: String(index + 1) } });
    }
  });
  if (!datasetPredicates(dataset).some((predicate) => isDatasetAnchor(predicate) || isDatasetParentAnchor(predicate))) {
    issues.push({ field, error: '@core.documents/template.dataset.anchor.missing', errorParams: { name } });
  }
  return issues;
};

/** O dataset ordena pela forma em LISTA — a que exige `DOCUMENT_DATASET_ORDER_LIST_SINCE_KERNEL`. */
export const usesDatasetOrderList = (dataset: Pick<DocumentTemplateDataset, 'orderBy'> | null | undefined): boolean =>
  Array.isArray(dataset?.orderBy);

/**
 * A FORMA da ordem de um dataset. A forma em texto continua aceita como sempre foi; a lista precisa
 * de ao menos uma chave, cada uma com caminho e sentido, e não convive com `direction` — que diria um
 * sentido para todas e contradiria o `dir` de cada uma.
 */
export const datasetOrderIssues = (
  dataset: Pick<DocumentTemplateDataset, 'orderBy' | 'direction'>,
  field: string,
): DocumentTemplateIssue[] => {
  const { orderBy } = dataset;
  if (orderBy === undefined || orderBy === null || typeof orderBy === 'string') return [];
  if (!Array.isArray(orderBy)) return [{ field, error: '@core.documents/template.dataset.order.invalid' }];
  const issues: DocumentTemplateIssue[] = [];
  if (orderBy.length === 0) issues.push({ field, error: '@core.documents/template.dataset.order.empty' });
  orderBy.forEach((order, index) => {
    const path = typeof order?.path === 'string' ? order.path.trim() : '';
    if (!path || !ORDER_DIRECTIONS.includes(order?.dir)) {
      issues.push({
        field,
        error: '@core.documents/template.dataset.order.key.invalid',
        errorParams: { position: String(index + 1), path, dir: String(order?.dir ?? '') },
      });
    }
  });
  if (dataset.direction !== undefined) {
    issues.push({ field, error: '@core.documents/template.dataset.order.direction' });
  }
  return issues;
};

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const base64DecodedSize = (content: string): number => {
  const padding = content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0;
  return Math.floor((content.length * 3) / 4) - padding;
};

type PdfOnlyShape = Pick<Partial<DocumentTemplateSpec>, 'format' | 'datasets' | 'body' | 'footer'>;

/** O modelo `markdown` que só um PDF comporta: lista longa ou paginação. */
export const isPdfOnly = (spec: PdfOnlyShape): boolean => hasLongList(spec) || usesPageLayout(spec);

/**
 * O que o modelo SABE produzir. A lista longa e a paginação tiram o DOCX: o Word de milhares de
 * linhas ficou fora da #129, e o Word não sabe de antemão quantas páginas terá. Oferecê-lo seria
 * oferecer um arquivo cortado, sem rodapé, ou uma recusa.
 */
const possibleOutputs = (spec: PdfOnlyShape): readonly DocumentOutputFormat[] => {
  const possible = spec.format ? DOCUMENT_OUTPUTS_BY_FORMAT[spec.format] ?? [] : [];
  return isPdfOnly(spec) ? possible.filter((output) => output === 'pdf') : possible;
};

/** O que o modelo produz de fato: o declarado, filtrado pelo que o formato sabe produzir. */
export const templateOutputs = (
  spec: Pick<DocumentTemplateSpec, 'format' | 'outputs'> & Pick<Partial<DocumentTemplateSpec>, 'datasets' | 'body' | 'footer'>,
): DocumentOutputFormat[] => {
  const possible = possibleOutputs(spec);
  const declared = spec.outputs && spec.outputs.length > 0 ? spec.outputs : possible;
  return declared.filter((output) => possible.includes(output));
};

export interface DocumentTemplateIssue extends TemplateIssue {
  field: string;
}

export const isPayloadTemplate = (spec: Pick<Partial<DocumentTemplateSpec>, 'source'>): boolean =>
  spec.source === 'payload';

/**
 * O parâmetro que pode ser o DONO do documento de um modelo `payload` (`belongsTo`): uma referência a
 * UM registro. Uma lista não diz a qual dos registros o arquivo pertence. É a mesma regra no motor que
 * gera, no seletor do editor do passo e na validação do pacote — por isso mora aqui, uma vez.
 */
export const isSingleRecordParameter = (
  parameter: Pick<WorkflowParameter, 'type' | 'entityType' | 'list'>,
): boolean =>
  parameter.type === 'EntityReference' && !!parameter.entityType && !parameter.list;

/** Os tipos de parâmetro de um modelo `payload` — os mesmos das automações. */
export const DOCUMENT_PARAMETER_TYPES: readonly WorkflowParameterType[] = [
  'String', 'Number', 'Date', 'Boolean', 'select', 'lookup', 'EntityReference', 'Object',
];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A FORMA dos parâmetros — a mesma conferência do editor de parâmetros das automações, em versão que
 * não depende do catálogo de telas: chave de identificador, sem repetição entre irmãos, tipo
 * conhecido, `Object` com campos e `EntityReference` com a coleção. Desce em `fields`.
 */
const parameterIssues = (parameters: unknown, prefix: string): DocumentTemplateIssue[] => {
  const issues: DocumentTemplateIssue[] = [];
  if (!Array.isArray(parameters)) {
    return [{ field: 'parameters', error: '@core.documents/template.parameters.invalid' }];
  }
  const seen = new Set<string>();
  for (const parameter of parameters as Partial<WorkflowParameter>[]) {
    const key = typeof parameter?.key === 'string' ? parameter.key : '';
    const path = prefix ? `${prefix}.${key}` : key;
    const add = (error: string, errorParams: Record<string, string>): void => {
      issues.push({ field: 'parameters', error, errorParams });
    };
    if (!IDENTIFIER.test(key)) {
      add('@core.documents/template.parameter.key.invalid', { key: path });
      continue;
    }
    if (seen.has(key)) add('@core.documents/template.parameter.duplicated', { key: path });
    seen.add(key);
    if (!DOCUMENT_PARAMETER_TYPES.includes(parameter.type as WorkflowParameterType)) {
      add('@core.documents/template.parameter.type.invalid', { key: path, type: String(parameter.type ?? '') });
      continue;
    }
    if (parameter.type === 'EntityReference' && !parameter.entityType?.trim()) {
      add('@core.documents/template.parameter.entity-missing', { key: path });
    }
    if (parameter.type === 'Object') {
      if (!Array.isArray(parameter.fields) || parameter.fields.length === 0) {
        add('@core.documents/template.parameter.object-empty', { key: path });
      } else {
        issues.push(...parameterIssues(parameter.fields, path));
      }
    }
  }
  return issues;
};

/** O que só um modelo `payload` precisa respeitar: não há tela, não há lista filha, não há registro. */
const payloadContractIssues = (spec: Partial<DocumentTemplateSpec>): DocumentTemplateIssue[] => {
  const issues: DocumentTemplateIssue[] = [];
  if ((spec.datasets ?? []).length > 0) {
    issues.push({ field: 'datasets', error: '@core.documents/template.payload.datasets' });
  }
  if (spec.destination === 'record') {
    issues.push({ field: 'destination', error: '@core.documents/template.payload.destination' });
  }
  if (spec.parameters !== undefined) issues.push(...parameterIssues(spec.parameters, ''));
  if (spec.sample !== undefined && !isPlainObject(spec.sample)) {
    issues.push({ field: 'sample', error: '@core.documents/template.payload.sample.invalid' });
  }
  return issues;
};

const at = (field: string, issues: TemplateIssue[]): DocumentTemplateIssue[] =>
  issues.map((one) => ({ field, ...one }));

/**
 * O rodapé e as marcas de paginação (#129, fase 2). Tudo é conferido na autoria, porque na geração a
 * marca fora do lugar não falha: sai vazia, e o termo de encerramento diria "contém  páginas".
 */
const pageLayoutIssues = (spec: Partial<DocumentTemplateSpec>, format: DocumentTemplateFormat): DocumentTemplateIssue[] => {
  const issues: DocumentTemplateIssue[] = [];
  const footer = typeof spec.footer === 'string' ? spec.footer : undefined;
  if (spec.footer !== undefined && footer === undefined) {
    issues.push({ field: 'footer', error: '@core.documents/template.footer.invalid' });
  }
  if (footer !== undefined && footer.trim() !== '') {
    if (format !== 'markdown') {
      issues.push({ field: 'footer', error: '@core.documents/template.footer.markdown-only', errorParams: { format } });
    } else {
      issues.push(...at('footer', parseTemplate(footer).issues));
    }
  }
  const inBody = bodyPageMarkers(spec);
  if (format === 'text' && inBody.size > 0) {
    issues.push({ field: 'body', error: '@core.documents/template.page-marker.pdf-only', errorParams: { format } });
  } else if (inBody.has(TEMPLATE_PAGE_NUMBER)) {
    issues.push({ field: 'body', error: '@core.documents/template.page-number.footer-only' });
  }
  if (usesPageLayout(spec) && (spec.outputs ?? []).length > 0 && !(spec.outputs ?? []).includes('pdf')) {
    issues.push({ field: 'outputs', error: '@core.documents/template.page-layout.pdf-only' });
  }
  return issues;
};

/**
 * Tudo o que se pode conferir sem o esquema do escritório e sem abrir o `.docx`. NUNCA lança.
 *
 * Os caminhos não são conferidos aqui: a tela pode não existir onde o pacote ainda não foi instalado,
 * e a mesma validação roda no empacotamento. Quem confere caminho é a geração, que tem o esquema.
 */
export const documentTemplateIssues = (spec: Partial<DocumentTemplateSpec>): DocumentTemplateIssue[] => {
  const issues: DocumentTemplateIssue[] = [];
  const push = (field: string, error: string, errorParams?: Record<string, string>): void => {
    issues.push(errorParams ? { field, error, errorParams } : { field, error });
  };

  const key = typeof spec.key === 'string' ? spec.key : '';
  if (!DOCUMENT_TEMPLATE_KEY_PATTERN.test(key) || key.length > DOCUMENT_TEMPLATE_KEY_MAX_LENGTH) {
    push('key', '@core.documents/template.key.invalid', { key });
  }
  if (typeof spec.title !== 'string' || !spec.title.trim()) push('title', '@core.documents/template.title.missing');
  if (spec.source !== undefined && !DOCUMENT_TEMPLATE_SOURCES.includes(spec.source)) {
    push('source', '@core.documents/template.source.invalid', { source: String(spec.source) });
  }
  if (isPayloadTemplate(spec)) {
    issues.push(...payloadContractIssues(spec));
  } else {
    const hasScreen = (typeof spec.collection === 'string' && spec.collection.trim() !== '')
      || (typeof spec.screenSourceId === 'string' && spec.screenSourceId.trim() !== '');
    if (!hasScreen) push('collection', '@core.documents/template.collection.missing');
    if (spec.parameters !== undefined) push('parameters', '@core.documents/template.parameters.record-source');
  }

  const format = spec.format;
  if (!format || !DOCUMENT_TEMPLATE_FORMATS.includes(format)) {
    push('format', '@core.documents/template.format.invalid', { format: String(format ?? '') });
    return issues;
  }

  if (format === 'markdown' || format === 'text') {
    if (typeof spec.body !== 'string' || !spec.body.trim()) push('body', '@core.documents/template.body.missing');
    else issues.push(...at('body', parseTemplate(spec.body).issues));
  } else {
    const content = typeof spec.content === 'string' ? spec.content : '';
    if (!content) push('content', '@core.documents/template.content.missing');
    else if (!BASE64.test(content)) push('content', '@core.documents/template.content.invalid');
    else if (base64DecodedSize(content) > DOCUMENT_TEMPLATE_MAX_BYTES) {
      push('content', '@core.documents/template.content.too-large', {
        maxKb: String(DOCUMENT_TEMPLATE_MAX_BYTES / 1024),
      });
    }
  }

  if (spec.encoding !== undefined || spec.lineEnding !== undefined) {
    if (format !== 'text') {
      push('encoding', '@core.documents/template.text-only', { format });
    } else {
      if (spec.encoding !== undefined && !DOCUMENT_TEXT_ENCODINGS.includes(spec.encoding)) {
        push('encoding', '@core.documents/template.encoding.invalid', { encoding: String(spec.encoding) });
      }
      if (spec.lineEnding !== undefined && !DOCUMENT_LINE_ENDINGS.includes(spec.lineEnding)) {
        push('lineEnding', '@core.documents/template.line-ending.invalid', { lineEnding: String(spec.lineEnding) });
      }
    }
  }

  const possible = DOCUMENT_OUTPUTS_BY_FORMAT[format];
  for (const output of spec.outputs ?? []) {
    if (!possible.includes(output)) {
      push('outputs', '@core.documents/template.output.unsupported', { format, output: String(output) });
    }
  }
  // Só o modelo que declara SÓ saídas que a lista longa tira: ele não teria o que gerar. Quem declara
  // `pdf` junto com `docx` continua válido — o DOCX some da escolha, o PDF fica.
  if (hasLongList(spec) && (spec.outputs ?? []).length > 0 && !(spec.outputs ?? []).includes('pdf')) {
    const longList = (spec.datasets ?? []).find(isLongListDataset);
    push('outputs', '@core.documents/template.long-list.pdf-only', {
      name: String(longList?.name ?? ''),
      max: String(DOCUMENT_DATASET_MAX_ROWS),
    });
  }

  issues.push(...pageLayoutIssues(spec, format));

  if (typeof spec.fileName === 'string' && spec.fileName.trim()) {
    issues.push(...at('fileName', parseTemplate(spec.fileName).issues));
  }

  if (spec.destination !== undefined && !isDocumentDestination(spec.destination)) {
    push('destination', '@core.documents/template.destination.invalid', { destination: String(spec.destination) });
  }
  if (spec.retentionDays !== undefined && !isRetentionDays(spec.retentionDays)) {
    push('retentionDays', '@core.documents/template.retention.invalid', {
      value: String(spec.retentionDays),
      max: String(DOWNLOAD_RETENTION_MAX_DAYS),
    });
  }

  const names = new Set<string>();
  (spec.datasets ?? []).forEach((dataset, index) => {
    const field = `datasets[${index}]`;
    if (!dataset || !IDENTIFIER.test(dataset.name ?? '')) {
      push(field, '@core.documents/template.dataset.name.invalid', { name: String(dataset?.name ?? '') });
    } else if (names.has(dataset.name)) {
      push(field, '@core.documents/template.dataset.name.duplicated', { name: dataset.name });
    } else {
      names.add(dataset.name);
    }
    if (!dataset?.from?.trim() && !dataset?.fromSourceId?.trim()) {
      push(field, '@core.documents/template.dataset.source.missing');
    } else if (dataset) {
      issues.push(...datasetWhereIssues(dataset, field));
    }
    if (dataset) issues.push(...datasetOrderIssues(dataset, field));
  });

  return issues;
};

export const DOCUMENT_TEMPLATE_POINT = 'document.template';

export const DOCUMENT_TEMPLATE_API_VERSION = '1.0.0';

/**
 * O ponto pelo qual um pacote traz modelos de documento.
 *
 * `allowedImplKinds: []`, como `i18n.messages`: o modelo é metadata pura, então qualquer pacote o
 * traz sem gesto de confiança — não há código a revisar. E não há materialização: o modelo do pacote
 * é DERIVADO do que está instalado, como a contribuição de UI. Desinstalar o leva embora, atualizar
 * o troca, e o escritório nunca fica com uma cópia velha que ele não pediu.
 */
export const DOCUMENT_EXTENSION_POINTS: ExtensionPointDefinition[] = [
  {
    id: DOCUMENT_TEMPLATE_POINT,
    apiVersion: DOCUMENT_TEMPLATE_API_VERSION,
    title: '@core.documents/point.template.title',
    description: '@core.documents/point.template.description',
    ownerPluginId: 'core.documents',
    allowedImplKinds: [],
    implRequired: false,
    multiple: true,
  },
];

export const documentTemplateContribution = (spec: DocumentTemplateSpec, priority?: number): Contribution => ({
  point: DOCUMENT_TEMPLATE_POINT,
  id: spec.key,
  apiVersion: DOCUMENT_TEMPLATE_API_VERSION,
  ...(priority === undefined ? {} : { priority }),
  metadata: spec as unknown as Record<string, unknown>,
});

/**
 * O problema é da GRAMÁTICA do texto, e não da forma do modelo. A gramática tolerante devolve a
 * melhor leitura possível e a geração diz onde está a lacuna; a forma errada não tem leitura nenhuma.
 */
export const isGrammarIssue = (issue: TemplateIssue): boolean => GRAMMAR_ISSUES.has(issue.error);

/**
 * Lê de volta o modelo de uma contribuição, descartando o que não tem FORMA de modelo. Nunca lança.
 * Um erro de gramática no texto não descarta: o modelo aparece, e a geração aponta a lacuna.
 */
export const documentTemplateOf = (contribution: Contribution): DocumentTemplateSpec | null => {
  if (contribution?.point !== DOCUMENT_TEMPLATE_POINT) return null;
  const spec = contribution.metadata as Partial<DocumentTemplateSpec> | undefined;
  if (!spec || typeof spec !== 'object') return null;
  return documentTemplateIssues(spec).some((one) => !isGrammarIssue(one)) ? null : (spec as DocumentTemplateSpec);
};

type TenantOnlyField = 'enabled' | 'basedOn' | 'updatedAt' | 'updatedBy';

/** O documento do escritório sem o que é só dele (o interruptor, a origem e o carimbo de quem gravou). */
const specOfTenantTemplate = (template: DocumentTemplate): Omit<DocumentTemplate, TenantOnlyField> => {
  const spec: Partial<DocumentTemplate> = { ...template };
  delete spec.enabled;
  delete spec.basedOn;
  delete spec.updatedAt;
  delete spec.updatedBy;
  return spec as Omit<DocumentTemplate, TenantOnlyField>;
};

/**
 * A impressão digital do modelo COMO A EXTENSÃO O DECLARA — antes de qualquer tradução de tela.
 * Subir a versão da extensão sem tocar o modelo não a move; trocar uma vírgula do texto, move.
 */
export const documentTemplateFingerprint = (spec: DocumentTemplateSpec): string =>
  contentFingerprint(spec);

/**
 * A cópia do escritório ficou para trás do original da extensão. Sem `basedOn` (cópia anterior ao
 * campo) a resposta é `false`: avisar sem saber seria alarme falso em toda cópia antiga.
 */
export const isTemplateCopyOutdated = (
  copy: Pick<DocumentTemplate, 'basedOn'>,
  packaged: DocumentTemplateSpec,
): boolean => typeof copy.basedOn === 'string' && copy.basedOn !== documentTemplateFingerprint(packaged);

/** A chave INSTALADA da tela de um `sourceId`, ou nada quando ela não está no escritório. */
export type ScreenKeyOfSource = (sourceId: string) => string | undefined;

/** Uma tela instalada como o modelo a enxerga: a chave, o `sourceId` e a coleção onde os registros moram. */
export interface TemplateScreen {
  key: string;
  sourceId?: string | null;
  collection?: string | null;
}

/**
 * As duas traduções que a resolução faz. A autoria fala de TELA (chave ou `sourceId`); a geração fala
 * de COLEÇÃO física — é por ela que o esquema é indexado, que o registro é lido e que a permissão
 * `<coleção>.update` é cobrada. A chave e a coleção só coincidem quando a tela não declara
 * `dataCollection`.
 */
export interface TemplateScreenIndex {
  keyOfSource: ScreenKeyOfSource;
  /** A coleção da tela de chave `screenKey`; sem tela com essa chave, o próprio valor, que já é coleção. */
  collectionOf: (screenKey: string) => string;
}

export const templateScreenIndex = (screens: readonly TemplateScreen[]): TemplateScreenIndex => {
  const keyBySource = new Map<string, string>();
  const collectionByKey = new Map<string, string>();
  for (const screen of screens) {
    if (screen.sourceId) keyBySource.set(screen.sourceId, screen.key);
    collectionByKey.set(screen.key, screen.collection || screen.key);
  }
  return {
    keyOfSource: (sourceId) => keyBySource.get(sourceId),
    collectionOf: (screenKey) => collectionByKey.get(screenKey) ?? screenKey,
  };
};

/**
 * A tela do modelo como CHAVE instalada. `screenSourceId` vence `collection`; sem tela instalada com
 * aquele `sourceId`, `null` — o modelo fala de registros que este escritório não tem.
 */
export const templateCollection = <T extends Pick<DocumentTemplateSpec, 'collection' | 'screenSourceId'>>(
  spec: T,
  screenKeyOf: ScreenKeyOfSource,
): string | null => {
  if (spec.screenSourceId) return screenKeyOf(spec.screenSourceId) ?? null;
  return spec.collection || null;
};

/** A coleção física da tela do modelo, ou `null` quando a tela não está no escritório. */
const installedCollection = (
  spec: Pick<DocumentTemplateSpec, 'collection' | 'screenSourceId'>,
  screens: TemplateScreenIndex,
): string | null => {
  const key = templateCollection(spec, screens.keyOfSource);
  return key === null ? null : screens.collectionOf(key);
};

/**
 * As listas com `from` na coleção FÍSICA dos filhos. `null` quando alguma aponta para uma tela que o
 * escritório não tem: o modelo repetiria uma lista que não existe, e a geração recusaria — melhor
 * não oferecê-lo.
 */
const installedDatasets = (
  datasets: readonly DocumentTemplateDataset[] | undefined,
  screens: TemplateScreenIndex,
): DocumentTemplateDataset[] | null => {
  const resolved: DocumentTemplateDataset[] = [];
  for (const dataset of datasets ?? []) {
    const from = dataset.fromSourceId ? screens.keyOfSource(dataset.fromSourceId) : dataset.from;
    if (!from) return null;
    resolved.push({ ...dataset, from: screens.collectionOf(from) });
  }
  return resolved;
};

/**
 * O conjunto que VALE: um modelo por chave, com `collection` e `datasets[].from` sempre a COLEÇÃO
 * física — a do registro sobre o qual o documento é gerado, e não a chave da tela que a descreve.
 *
 * Os do pacote entram na ordem do registro (prioridade, depois `pluginId`) e o primeiro de cada
 * chave vence — a mesma regra de toda contribuição disputada. Depois o escritório: o documento dele
 * substitui o do pacote na mesma chave, e `enabled: false` tira a chave de circulação, que é como o
 * escritório recusa um modelo de pacote sem desinstalar a extensão inteira.
 */
export const resolveDocumentTemplates = (
  packaged: readonly QualifiedContribution[],
  tenant: readonly DocumentTemplate[],
  screens: TemplateScreenIndex = templateScreenIndex([]),
): ResolvedDocumentTemplate[] => {
  const byKey = new Map<string, ResolvedDocumentTemplate>();

  for (const contribution of packaged) {
    const spec = documentTemplateOf(contribution);
    if (!spec || byKey.has(spec.key)) continue;
    if (isPayloadTemplate(spec)) {
      byKey.set(spec.key, { ...spec, collection: '', origin: 'plugin', pluginId: contribution.pluginId });
      continue;
    }
    // A tela que não está no escritório tira o modelo de circulação, sem tomar a chave de ninguém.
    const collection = installedCollection(spec, screens);
    const datasets = installedDatasets(spec.datasets, screens);
    if (collection === null || datasets === null) continue;
    byKey.set(spec.key, {
      ...spec,
      collection,
      ...(spec.datasets ? { datasets } : {}),
      origin: 'plugin',
      pluginId: contribution.pluginId,
    });
  }

  for (const template of tenant) {
    const packagedOne = byKey.get(template.key);
    if (template.enabled === false) {
      byKey.delete(template.key);
      continue;
    }
    const overrides = packagedOne ? { pluginId: packagedOne.pluginId, overridesPlugin: true } : {};
    if (isPayloadTemplate(template)) {
      byKey.set(template.key, { ...specOfTenantTemplate(template), collection: '', origin: 'tenant', ...overrides });
      continue;
    }
    const collection = installedCollection(template, screens);
    const datasets = installedDatasets(template.datasets, screens);
    if (collection === null || datasets === null) {
      byKey.delete(template.key);
      continue;
    }
    byKey.set(template.key, {
      ...specOfTenantTemplate(template),
      collection,
      ...(template.datasets ? { datasets } : {}),
      origin: 'tenant',
      ...overrides,
    });
  }

  return [...byKey.values()].sort((left, right) => left.title.localeCompare(right.title));
};

/** Os modelos que servem aos registros de uma coleção física. Um modelo `payload` não serve a registro nenhum. */
export const templatesForCollection = (
  templates: readonly ResolvedDocumentTemplate[],
  collection: string,
): ResolvedDocumentTemplate[] =>
  templates.filter((template) => !isPayloadTemplate(template) && template.collection === collection);

/**
 * O texto do arquivo `text` como ele vai para o disco: as quebras do modelo (o editor grava `\n`, um
 * modelo colado do Windows traz `\r\n`) viram TODAS a quebra declarada, e em Latin-1 o caractere que a
 * codificação não tem vira `?`. O passo seguinte — os bytes — é do renderizador.
 */
export const textDocumentContent = (
  text: string,
  options: { encoding?: DocumentTextEncoding; lineEnding?: DocumentLineEnding },
): string => {
  const lines = text.replace(/\r\n?/g, '\n');
  const ended = options.lineEnding === 'crlf' ? lines.replace(/\n/g, '\r\n') : lines;
  if (options.encoding !== 'latin1') return ended;
  return [...ended].map((char) => ((char.codePointAt(0) ?? 0) > 0xff ? '?' : char)).join('');
};
