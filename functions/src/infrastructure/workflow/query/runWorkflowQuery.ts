import type { WorkflowContext } from '../../../domain/entities/WorkflowContext';
import type { IWorkflowQueryRepository, WorkflowEqualityFilter, WorkflowQueryRow } from '../../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../../domain/repositories/IWorkflowRecordFetcher';
import type { IScreenDefinitionProvider } from '../../../domain/repositories/IScreenDefinitionProvider';
import { resolveMapping } from '../../../domain/engine/InputMapping';
import { getValueAtPath, parsePath, resolvePath } from '../../../domain/schema/pathResolver';
import type { PathResolution, PathRoot, SchemaContext } from '../../../domain/schema/pathResolver';
import { buildHydrationPlan } from '../../../domain/schema/hydrationPlan';
import { withEntityDisplayName } from '../../../domain/schema/entityRegistry';
import { collectHopRecordRefs, materializeHops, recordKey } from '../../../domain/schema/materialize';
import type { QueryOrderBy, QueryPredicate, QuerySpec } from '../../../domain/schema/querySpec';
import { QUERY_MAX_RESULTS, QUERY_MAX_SCAN, resolveQueryTable, validateQuerySpec } from '../../../domain/schema/querySpec';
import { applyDerivedFields, collectDerivedFieldKeys } from '../../../domain/schema/recordRules';
import { withAmbientTimeZone } from '../../../domain/schema/clockGate';
import { withAmbientBusinessCalendars } from '../../../domain/schema/time/businessDaysGate';
import type { BusinessCalendarSet } from '../../../domain/schema/time/businessDays';
import { tableMentionsBusinessDays } from '../../../domain/schema/recordRules';
import { businessCalendarsFor } from '../../../domain/services/businessCalendarScope';
import { compareValues, evaluateResolvedPredicate } from '../../../domain/schema/predicateMatch';
import { deterministicRecordOrder } from '../../../domain/schema/recordOrder';
import type { ResolvedPredicate as SharedResolvedPredicate } from '../../../domain/schema/predicateMatch';
import type { RecordReader } from '../../../domain/schema/memberVisibility';
import { indexServesRange } from '../../../domain/schema/plugin/backendRequirement';
import type { FirestoreIndexSpec } from '../../../domain/schema/plugin/backendRequirement';
import { containerCeilingOf, governingVisibility, readerSeesAll, VISIBILITY_ROOT_FIELD, visibilityLookupOf } from '../../../domain/schema/memberVisibility';
import { readerFetcher, scanReaderRows, visibleRowsOf } from './readerScope';
import { compareDocumentIds } from './documentIdOrder';
import { pushableList } from './equalityPushdown';
import { PARENT_JOIN_MAX_PARENTS, parentJoinOf, rangePushdownOf, readChildrenOfParents } from './parentJoin';
import type { ChildScan, ParentJoin } from './parentJoin';
import { scanByText } from './textScan';
import type { RecordTextQuery } from './textScan';

/**
 * Os tetos da consulta, fornecidos por quem chama.
 *
 * Eram constantes fixas, e continuam sendo o PADRÃO — o caminho do workflow não muda uma linha. O
 * relatório precisa varrer mais que 300 para que um total seja um total, e a estratégia índice-free
 * é preservada: o que muda é quantos documentos a varredura traz, nunca como ela é montada.
 */
export interface WorkflowQueryLimits {
  maxScan: number;
  maxResults: number;
}

export const DEFAULT_WORKFLOW_QUERY_LIMITS: WorkflowQueryLimits = {
  maxScan: QUERY_MAX_SCAN,
  maxResults: QUERY_MAX_RESULTS,
};

export interface WorkflowQueryDeps {
  queryRepository: IWorkflowQueryRepository;
  fetcher: IWorkflowRecordFetcher;
  screenProvider: IScreenDefinitionProvider;
}

export interface WorkflowQueryResult {
  count: number;
  results: Record<string, unknown>[];
  first: Record<string, unknown> | null;
  /** Quantos documentos a varredura trouxe. */
  scanned: number;
  /**
   * A varredura NÃO bateu no teto — ou seja, ela viu a coleção inteira que os filtros de igualdade
   * delimitam.
   *
   * Enquadrado no positivo de propósito: o padrão de um campo esquecido não pode ser "está tudo
   * bem". Isto conserta um defeito latente que já atingia o passo "Buscar Registros": um fluxo que
   * consulta 5000 registros vê 300 e não tinha como saber.
   */
  complete: boolean;
  /**
   * Ficou algo de fora da resposta: o teto de varredura foi atingido, ou mais registros atendiam do que
   * o `limit` (ou o teto de resultados) deixou levar. É o que separa "são só estes" de "são estes, e há
   * mais".
   */
  hasMore: boolean;
  /**
   * Na leitura em páginas (`QuerySpec.page`), o valor de `page.after` da próxima página; `null` quando a
   * coleção acabou. Fora dela, sempre `null`.
   */
  cursor: string | null;
  /**
   * Os filtros desceram TODOS ao banco — nenhum em memória, nem leitura por id, nem leitor restrito,
   * nem página —, e o banco sozinho responde quais documentos atendem. É o que deixa o relatório pedir
   * o total ao Firestore com a certeza de que ele conta os mesmos registros.
   */
  pushdown?: { collection: string; filters: WorkflowEqualityFilter[] };
}

export type WorkflowQueryOutcome =
  | { ok: true; value: WorkflowQueryResult }
  /** `error` é uma REFERÊNCIA de mensagem; `errorParams` traz o que a frase interpola. */
  | { ok: false; error: string; errorParams?: Record<string, string> };

interface ResolvedPredicate extends QueryPredicate {
  resolvedValue: unknown;
}

/** O predicado local no formato do avaliador COMPARTILHADO, que é o mesmo do relatório. */
const asShared = (predicate: ResolvedPredicate): SharedResolvedPredicate =>
  ({ path: predicate.path, op: predicate.op, value: predicate.resolvedValue });

const applyOrdering = (records: Record<string, unknown>[], orderBy: QueryOrderBy[]): Record<string, unknown>[] =>
  [...records].sort((left, right) => {
    for (const order of orderBy) {
      const lv = getValueAtPath(left, parsePath(order.path));
      const rv = getValueAtPath(right, parsePath(order.path));
      const c = compareValues(lv, rv) ?? 0;
      if (c !== 0) return order.dir === 'desc' ? -c : c;
    }
    return 0;
  });

export const applyDeterministicOrdering = (
  records: Record<string, unknown>[],
  orderBy: QueryOrderBy[],
): Record<string, unknown>[] =>
  [...records].sort(deterministicRecordOrder(
    orderBy,
    (record, path) => getValueAtPath(record, parsePath(path)),
    (record) => String(record.id ?? ''),
  ));

/**
 * Como quem chama quer a ordem. `deterministicOrder` troca a ordem simples pela do `latest` — vazio
 * por último, depois `createdAt`, depois o id — e é o que um documento usa: com `limit`, um empate
 * resolvido ao acaso decide QUAIS registros entram. Fica opcional para que a automação e o Script
 * continuem recebendo exatamente a ordem de sempre.
 */
export interface RecordQueryOptions {
  deterministicOrder?: boolean;
  /** O valor já resolvido de `spec.page.after`, quando a consulta lê em páginas. */
  pageAfter?: unknown;
  /** A consulta dos PAIS de uma junção (#128): ela mesma não junta de novo — um salto por consulta. */
  withoutParentJoin?: boolean;
  /**
   * Quem a visibilidade restringe lê pela consulta de sempre, e o que ele não vê sai DEPOIS (#134, fase 2).
   * É a leitura dos filhos de pais que o próprio leitor escolheu: a varredura restrita descartaria o `in`
   * dos pais e percorreria, a cada lote, tudo o que ele vê na coleção. A hidratação continua como ele.
   */
  visibleAfterRead?: boolean;
  /**
   * Os índices compostos que as extensões instaladas declaram (#147). Quando um deles serve as igualdades
   * da consulta mais uma faixa de datas, a faixa desce junto, e a leitura em páginas segue (campo, id). É
   * opt-in de quem chama porque um índice declarado pode ainda não existir no projeto, e a consulta que o
   * usa FALHA: só quem sabe repetir a leitura sem ele — o documento — o passa.
   */
  declaredIndexes?: readonly FirestoreIndexSpec[];
  /**
   * De onde vêm os registros: só os que têm estas palavras nos termos de busca (#151). Todo predicado é
   * conferido em memória sobre eles, e a visibilidade, registro a registro. Não se combina com `page`.
   */
  text?: RecordTextQuery;
}

type PageCursor = { ok: true; after: string | undefined } | { ok: false };

/**
 * O cursor recebido. Vazio é a primeira página; um valor que não é texto é RECUSADO, e não tratado
 * como começo — recomeçar em silêncio faria a automação que percorre a coleção voltar ao início para
 * sempre.
 */
const pageCursor = (value: unknown): PageCursor => {
  if (value === undefined || value === null || value === '') return { ok: true, after: undefined };
  return typeof value === 'string' ? { ok: true, after: value } : { ok: false };
};

/**
 * O caminho como um campo DO DOCUMENTO, ou `null` quando o banco não pode responder por ele.
 *
 * É aqui que a consulta decide, a partir do esquema, o que ela pergunta ao Firestore e o que ela
 * filtra em memória — e a divisão é sempre a mesma, seja quem chamar: o relatório, o passo de
 * automação ou o Script.
 *
 * Só IGUALDADE desce, e é de propósito: uma conjunção de igualdades é servida pela junção dos
 * índices de campo único, que toda coleção ganha de graça. Coleção de tenant nasce em tempo de
 * execução, e nenhum índice composto pode ser declarado para ela — um `in` ou um `array-contains`
 * ao lado de outro filtro faria a consulta FALHAR pedindo um índice que ninguém tem como criar.
 * Filtrar em memória custa varredura; pedir um índice inexistente custa o relatório inteiro.
 *
 * A referência TERMINAL é um campo do documento como outro qualquer — o documento guarda o id, e é
 * a hidratação, depois e em memória, que põe o registro apontado no lugar dele. Tratá-la como
 * caminho profundo mandava para a memória, e para dentro do teto de varredura, uma pergunta que o
 * banco responde sozinho. Quando ela é navegada pelo nome do apontado (`cliente` para `clienteId`),
 * quem desce é a chave que o documento realmente guarda.
 *
 * Ficam fora, e vão para a memória: o caminho que ENTRA na coleção apontada (`cliente.cidade`), a
 * referência de vários e o campo de lista — ali `==` compara a lista inteira, e a pergunta de um
 * filtro é de pertinência.
 */
const documentFieldPath = (resolution: PathResolution, path: string): string | null => {
  if (resolution.hops.length === 0) {
    const isList = resolution.node.kind === 'scalar' && resolution.node.type === 'stringArray';
    return isList ? null : path;
  }
  if (resolution.hops.length > 1) return null;

  const hop = resolution.hops[0];
  return hop.materializeAt === path && !hop.multi ? hop.atPath : null;
};

/**
 * O tipo primitivo que o documento GUARDA no caminho que desce — o id de uma referência é texto —, ou
 * `null` quando uma lista de valores não pode descer ali (data é Timestamp no documento).
 */
const storedPrimitiveOf = (resolution: PathResolution): 'string' | 'number' | 'boolean' | null => {
  if (resolution.hops.length > 0) return 'string';
  const node = resolution.node;
  if (node.kind !== 'scalar') return null;
  return node.type === 'string' || node.type === 'number' || node.type === 'boolean' ? node.type : null;
};

/**
 * O filtro do banco para um predicado que já pode descer, ou `null` quando ele fica em memória.
 *
 * Lista de um vira igualdade; de vários, `in` — que a memória já lia como "qualquer um deles" tanto no
 * `eq` quanto no `in` (#86). Um `in` só por consulta: o Firestore multiplica as disjunções de dois e
 * recusa acima de 30.
 */
const equalityFilterFor = (
  atPath: string,
  predicate: ResolvedPredicate,
  resolution: PathResolution,
  inTaken: boolean,
): WorkflowEqualityFilter | null => {
  const value = predicate.resolvedValue;
  if (!Array.isArray(value)) return predicate.op === 'eq' ? { path: atPath, value } : null;
  const list = pushableList(value, storedPrimitiveOf(resolution));
  if (list === null) return null;
  if (list.length === 1) return { path: atPath, value: list[0] };
  return inTaken ? null : { path: atPath, value: list, op: 'in' };
};

const isDocumentIdPath = (resolution: PathResolution, path: string): boolean =>
  resolution.hops.length === 0 && path.trim() === 'id';

/**
 * Os ids que um predicado sobre o id DO DOCUMENTO pede, ou `null` quando ele não é uma busca por id.
 *
 * O documento não guarda o próprio id — o repositório o retira antes de gravar —, então `id == X`
 * descido como filtro de campo voltava SEMPRE vazio, e `id in [...]` só via o que coubesse no teto
 * de varredura. Ler por id é o que o banco responde sem índice nenhum e sem varredura: a pergunta
 * "leia o registro X" deixa de depender de o id ter chegado por uma referência do evento.
 */
const requestedDocumentIds = (predicate: ResolvedPredicate): string[] | null => {
  const value = predicate.resolvedValue;
  if (predicate.op === 'eq') {
    return typeof value === 'string' || typeof value === 'number' ? [String(value)] : null;
  }
  if (predicate.op === 'in' && Array.isArray(value)) {
    return value
      .filter((item): item is string | number => typeof item === 'string' || typeof item === 'number')
      .map(String);
  }
  return null;
};

const intersectIds = (current: string[] | null, next: string[]): string[] =>
  current === null ? [...new Set(next)] : current.filter((id) => next.includes(id));

const rowsByDocumentId = async (
  ids: string[],
  tenantId: string,
  collection: string,
  fetcher: IWorkflowRecordFetcher,
): Promise<WorkflowQueryRow[]> => {
  if (ids.length === 0) return [];
  const fetched = await fetcher.fetchByIds(tenantId, collection, ids);
  return ids.flatMap((id) => {
    const data = fetched.get(id);
    return data ? [{ id, data }] : [];
  });
};

/**
 * Traz os registros apontados pelos CAMINHOS e os põe no lugar dos ids — nível a nível, uma leitura
 * por coleção por nível. É o mesmo par do `WorkflowContextHydrator` (`buildHydrationPlan` +
 * `materializeHops`), aplicado a uma lista em vez de ao evento.
 */
export const hydrateRecords = async (
  rows: WorkflowQueryRow[],
  root: PathRoot,
  ctx: SchemaContext,
  paths: string[],
  tenantId: string,
  fetcher: IWorkflowRecordFetcher,
): Promise<Record<string, unknown>[]> => {
  const baseRecords: Record<string, unknown>[] = rows.map((row) => ({ id: row.id, ...row.data }));
  if (paths.length === 0) return baseRecords;

  const plan = buildHydrationPlan(ctx, root, paths);
  if (plan.levels.length === 0) return baseRecords;

  const cache = new Map<string, Record<string, unknown> | null>();
  let records: Record<string, unknown>[] = baseRecords;

  for (const hops of plan.levels) {
    if (hops.length === 0) continue;

    const missingRefs = records
      .flatMap((record) => collectHopRecordRefs(record, hops))
      .filter((ref) => !cache.has(recordKey(ref.collection, ref.id)));

    const idsByCollection = new Map<string, Set<string>>();
    for (const ref of missingRefs) {
      const set = idsByCollection.get(ref.collection) ?? new Set<string>();
      set.add(ref.id);
      idsByCollection.set(ref.collection, set);
    }
    for (const [collection, ids] of idsByCollection) {
      const fetched = await fetcher.fetchByIds(tenantId, collection, [...ids]);
      fetched.forEach((data, id) => cache.set(recordKey(collection, id), data && withEntityDisplayName(collection, data)));
    }

    records = records.map((record) => materializeHops(record, hops, cache));
  }

  return records;
};

/**
 * Quem consulta, quando não é uma execução de automação: o escritório e o fuso em que `today()` diz
 * que dia é. A geração de documento consulta os registros filhos por aqui.
 */
export interface RecordQueryScope {
  tenantId: string;
  timeZone?: string;
  /** Os calendários de dias úteis já carregados pela execução, quando ela os tem. */
  businessCalendars?: BusinessCalendarSet | null;
  /** Carrega os calendários quando um campo derivado da tabela conta dias úteis e ninguém os trouxe. */
  businessCalendarsOf?(tenantId: string): Promise<BusinessCalendarSet | null>;
  /**
   * A pessoa a quem o resultado é entregue (`WorkflowContext.reader`). Presente, a visibilidade por
   * registro vale: a consulta traz só o que ela vê, e a hidratação não entrega o registro apontado que
   * ela não vê. Ausente, quem lê é o escritório.
   */
  reader?: RecordReader | null;
}

export async function runWorkflowQuery(
  spec: QuerySpec,
  context: WorkflowContext,
  deps: WorkflowQueryDeps,
  limits: WorkflowQueryLimits = DEFAULT_WORKFLOW_QUERY_LIMITS,
  options: Pick<RecordQueryOptions, 'text'> = {},
): Promise<WorkflowQueryOutcome> {
  const values = spec.where.map((predicate) => (predicate.value ? resolveMapping(predicate.value, context) : undefined));
  const pageAfter = spec.page?.after ? resolveMapping(spec.page.after, context) : undefined;
  return runRecordQuery(
    spec,
    values,
    {
      tenantId: context.execution.tenantId,
      timeZone: context.services.timeZone,
      businessCalendars: context.services.businessCalendars,
      businessCalendarsOf: context.services.businessCalendarsOf,
      reader: context.reader,
    },
    deps,
    limits,
    { ...options, pageAfter },
  );
}

/**
 * A consulta sem o contexto de execução: os valores dos predicados já chegam resolvidos, na ordem de
 * `spec.where`. É o mesmo caminho — mesma divisão entre o que desce ao Firestore e o que fica em
 * memória, mesmos tetos, mesma derivação na leitura —, e por isso uma automação e um documento que
 * fazem a mesma pergunta recebem a mesma resposta.
 */
export async function runRecordQuery(
  spec: QuerySpec,
  values: unknown[],
  scope: RecordQueryScope,
  deps: WorkflowQueryDeps,
  limits: WorkflowQueryLimits = DEFAULT_WORKFLOW_QUERY_LIMITS,
  options: RecordQueryOptions = {},
): Promise<WorkflowQueryOutcome> {
  const tenantId = scope.tenantId;
  const ctx = await deps.screenProvider.getSchemaContext(tenantId);

  const issues = validateQuerySpec(spec, ctx);
  if (issues.length > 0) {
    return {
      ok: false,
      error: '@core.automation/query.invalid',
      errorParams: { detail: issues.map((issue) => `${issue.field}: ${issue.error}`).join('; ') },
    };
  }

  const resolved = resolveQueryTable(spec.table, ctx);
  if (!resolved) {
    return {
      ok: false,
      error: '@core.automation/mutation.table.unknown',
      errorParams: { table: spec.table },
    };
  }

  const paging = spec.page !== undefined;
  const cursor = paging ? pageCursor(options.pageAfter) : { ok: true as const, after: undefined };
  if (!cursor.ok) {
    return {
      ok: false,
      error: '@core.automation/query.page.cursor-invalid',
      errorParams: { cursor: JSON.stringify(options.pageAfter) ?? '' },
    };
  }
  const after = cursor.after;
  const page = paging ? { after } : undefined;
  const text = options.text ?? null;

  // Campo derivado (`logic.derive`) não existe no documento: ele é avaliado na leitura, logo abaixo.
  // Um predicado sobre ele NUNCA pode virar filtro de igualdade no Firestore — a consulta voltaria
  // vazia, e vazio não se distingue de "nenhum registro atende". Ele fica em memória, como já ficam
  // os predicados de caminho profundo.
  const derivedKeys = collectDerivedFieldKeys(ctx, spec.table);
  const isDerivedPath = (path: string): boolean => derivedKeys.has(path.split('.')[0]);

  const predicates: ResolvedPredicate[] = spec.where.map((predicate, index) => ({
    ...predicate,
    resolvedValue: values[index],
  }));

  const equalityFilters: WorkflowEqualityFilter[] = [];
  let memoryPredicates: ResolvedPredicate[] = [];
  let documentIds: string[] | null = null;
  const resolutions = new Map<ResolvedPredicate, PathResolution>();
  const resolutionOf = (predicate: ResolvedPredicate): PathResolution => resolutions.get(predicate) as PathResolution;
  for (const predicate of predicates) {
    const resolution = resolvePath(ctx, resolved.root, parsePath(predicate.path));
    resolutions.set(predicate, resolution);
    if (isDocumentIdPath(resolution, predicate.path)) {
      const ids = text ? null : requestedDocumentIds(predicate);
      if (ids !== null) documentIds = intersectIds(documentIds, ids);
      memoryPredicates.push(predicate);
      continue;
    }
    // Data contra TEXTO não desce: o documento guarda um Timestamp, e o Firestore compara tipos
    // diferentes como diferentes — "2026-10-01" nunca seria igual a nada. Em memória o texto vira o
    // dia inteiro, que é o que quem filtra por um dia está perguntando.
    const isDateAgainstText =
      resolution.node.kind === 'scalar' &&
      resolution.node.type === 'date' &&
      typeof predicate.resolvedValue === 'string';
    const atPath =
      (predicate.op === 'eq' || predicate.op === 'in') &&
      predicate.resolvedValue !== undefined &&
      !isDateAgainstText &&
      !isDerivedPath(predicate.path)
        ? documentFieldPath(resolution, predicate.path)
        : null;
    const filter = atPath === null
      ? null
      : equalityFilterFor(atPath, predicate, resolution, equalityFilters.some((one) => one.op === 'in'));

    if (filter !== null) equalityFilters.push(filter);
    else memoryPredicates.push(predicate);
  }

  // Quem lê pode ver só parte da coleção (`memberVisibility`). O fetcher filtrado vale para a leitura
  // por id e para a hidratação; a varredura de quem é restrito pergunta ao banco só pelo que o nomeia.
  const fetcher = readerFetcher(deps.fetcher, ctx, scope.reader);
  // Quem decide é a declaração que GOVERNA a coleção: a dela, ou a da raiz, na que herda (#66).
  const governing = governingVisibility(visibilityLookupOf(ctx), resolved.physicalCollection);
  const seesAll = governing !== null && !!scope.reader && readerSeesAll(governing.spec, governing.collection, scope.reader.permissions);
  const ceiling = containerCeilingOf(governing, scope.reader);
  // Quem supervisiona estreitado a UM container (#107) pergunta só `visibilityRoot == container`: é uma
  // igualdade como outra, e é ela que deixa o banco somar o total exato quando a varredura não cabe no
  // teto — a varredura restrita não desce, e o total do mês da empresa grande sairia parcial.
  // Na busca por texto a igualdade não vai ao banco: lá quem estreita é a conferência registro a registro.
  const singleRoot = !text && governing?.root && seesAll && ceiling?.length === 1 ? ceiling[0] : null;
  if (singleRoot !== null) equalityFilters.push({ path: VISIBILITY_ROOT_FIELD, value: singleRoot });
  // Restringe quem não supervisiona, e também quem tem teto de containers (#74) — que a supervisão não supera.
  const restriction = governing && scope.reader && singleRoot === null && (!seesAll || ceiling !== null)
    ? governing
    : null;

  // Com ids em mãos, a leitura é direta e a varredura não acontece: os demais filtros de igualdade
  // são conferidos em memória, sobre os poucos registros pedidos. A varredura de quem é restrito
  // também os confere: metade das consultas dela não os leva.
  const byId = documentIds !== null;

  // O filtro sobre um campo do PAI (`order.company`) escolhe os filhos pelos ids dos pais (#128). A
  // leitura em páginas e por id ficam fora: a primeira segue o cursor por id, a segunda já é direta.
  const join = !paging && !byId && !text && !options.withoutParentJoin
    ? parentJoinOf(memoryPredicates, resolutionOf, isDerivedPath)
    : null;
  let joined = join
    ? await readThroughParent(join, ctx, scope, deps, limits, tenantId, resolved.physicalCollection, equalityFilters)
    : null;
  // Quem a visibilidade restringe: a consulta dos pais já rodou como ele, e dos filhos lidos fica só o que
  // ele vê — antes de qualquer outra coisa tocá-los. A junção que bateu no teto cede à varredura dele, que
  // pergunta ao banco só pelo que o nomeia e pode caber onde os filhos de todos não couberam.
  if (joined && restriction !== null && scope.reader) {
    joined = joined.complete
      ? { rows: await visibleRowsOf(deps.fetcher, ctx, scope.reader, tenantId, resolved.physicalCollection, joined.rows), complete: true }
      : null;
  }

  // A faixa de datas desce SOZINHA (#128): ao lado de qualquer igualdade — inclusive a do container que o
  // próprio kernel acrescenta — pediria índice composto. Com a igualdade, ela fica em memória, como sempre.
  const range = !paging && !byId && !text && !joined && restriction === null && equalityFilters.length === 0
    ? rangePushdownOf(memoryPredicates, resolutionOf, isDerivedPath)
    : null;
  if (range) {
    equalityFilters.push(...range.filters);
    memoryPredicates = memoryPredicates.filter((predicate) => !range.predicates.includes(predicate));
  }
  // Ao lado das igualdades, a faixa desce pelo índice composto que uma extensão instalada DECLARA para
  // exatamente essas igualdades com essa faixa (#147). É ela que faz a leitura crescer com o período, e não
  // com o histórico da âncora.
  const indexedCandidate = !range && !byId && !text && !joined && (options.declaredIndexes?.length ?? 0) > 0
    && equalityFilters.length > 0 && equalityFilters.every((filter) => filter.op !== 'array-contains')
    ? rangePushdownOf(memoryPredicates, resolutionOf, isDerivedPath)
    : null;
  const indexedRange = indexedCandidate && (options.declaredIndexes ?? []).some((index) => indexServesRange(
    index,
    resolved.physicalCollection,
    equalityFilters.map((filter) => filter.path),
    indexedCandidate.filters[0].path,
  ))
    ? indexedCandidate
    : null;
  if (indexedRange) {
    equalityFilters.push(...indexedRange.filters);
    memoryPredicates = memoryPredicates.filter((predicate) => !indexedRange.predicates.includes(predicate));
  }
  // Com a faixa no banco, quem a visibilidade restringe lê o PERÍODO e perde depois o que não vê. A
  // varredura restrita perguntaria pelo que o nomeia em toda a história — justamente o que cresce sem fim.
  const visibleAfterRead = options.visibleAfterRead === true || indexedRange !== null || text !== null;
  const scanPage = page && indexedRange ? { ...page, orderField: indexedRange.filters[0].path } : page;
  // Sem o `in` do filtro: a raiz herdada já pergunta `visibilityRoot in [...]`, e os dois juntos
  // passariam do teto de disjunções. Esta varredura confere todo predicado em memória, então nada se perde.
  const restrictedScan = !byId && !joined && restriction !== null && scope.reader && !visibleAfterRead
    ? await scanReaderRows(
      deps.queryRepository,
      tenantId,
      resolved.physicalCollection,
      equalityFilters.filter((filter) => filter.op !== 'in'),
      restriction,
      scope.reader,
      limits.maxScan,
      page,
    )
    : null;
  // Na junção, TODO predicado é conferido de novo em memória: o que desceu só poupou leitura, e a resposta
  // é a mesma da varredura — nunca um registro que ela não traria.
  if (byId || restrictedScan || joined || text) {
    memoryPredicates.push(...predicates.filter((predicate) => !memoryPredicates.includes(predicate)));
  }
  // Em páginas, os ids pedidos seguem a mesma ordem da varredura, e só os depois do cursor contam.
  const pendingIds = documentIds !== null && paging
    ? documentIds
      .filter((id) => after === undefined || compareDocumentIds(id, after) > 0)
      .sort(compareDocumentIds)
    : documentIds;
  const requestedIds = pendingIds?.slice(0, limits.maxScan) ?? [];
  const textScan = text ? await scanByText(deps.queryRepository, tenantId, resolved.physicalCollection, text) : null;
  const scannedRows = byId
    ? await rowsByDocumentId(requestedIds, tenantId, resolved.physicalCollection, fetcher)
    : textScan?.rows
      ?? joined?.rows
      ?? restrictedScan?.rows
      ?? await deps.queryRepository.queryByEquality(tenantId, resolved.physicalCollection, equalityFilters, limits.maxScan, scanPage);
  const complete = byId
    ? (pendingIds?.length ?? 0) <= limits.maxScan
    : textScan?.complete ?? joined?.complete ?? restrictedScan?.complete ?? scannedRows.length < limits.maxScan;
  // O cursor e o "completo" seguem o que foi VARRIDO; só a resposta perde o que o leitor não vê.
  const rows = visibleAfterRead && restriction !== null && scope.reader && !byId && !joined
    ? await visibleRowsOf(deps.fetcher, ctx, scope.reader, tenantId, resolved.physicalCollection, scannedRows)
    : scannedRows;

  const pathsToHydrate = [
    ...new Set([
      ...spec.projections,
      ...memoryPredicates.map((predicate) => predicate.path),
      ...(spec.orderBy?.map((order) => order.path) ?? []),
    ]),
  ];

  const hydrated = await hydrateRecords(rows, resolved.root, ctx, pathsToHydrate, tenantId, fetcher);

  // O instante é um só para a consulta inteira: dois registros da mesma resposta não podem discordar
  // sobre que dia é hoje.
  const at = new Date();
  const calendars =
    derivedKeys.size === 0
      ? undefined
      : await businessCalendarsFor(scope, tenantId, tableMentionsBusinessDays(ctx, spec.table));
  const materialized =
    derivedKeys.size === 0
      ? hydrated
      : withAmbientBusinessCalendars(calendars, () =>
          withAmbientTimeZone(scope.timeZone, () =>
            hydrated.map((record) => applyDerivedFields(ctx, spec.table, record, at)),
          ),
        );

  let results = materialized.filter((record) =>
    memoryPredicates.every((predicate) => evaluateResolvedPredicate(record, asShared(predicate))),
  );
  if (spec.orderBy && spec.orderBy.length > 0) {
    results = options.deterministicOrder
      ? applyDeterministicOrdering(results, spec.orderBy)
      : applyOrdering(results, spec.orderBy);
  }
  const cap = Math.min(spec.limit, limits.maxResults);
  const limited = results.slice(0, cap);
  const truncated = results.length > cap;

  // O próximo cursor é o último registro CONSUMIDO: o último entregue, quando o corte foi o `limit`; o
  // último varrido, quando foi o teto de varredura. Como cada página consome pelo menos um registro, a
  // sequência sempre avança.
  const lastScannedId = byId ? requestedIds[requestedIds.length - 1] : scannedRows[scannedRows.length - 1]?.id;
  const nextCursor = !paging
    ? null
    : truncated
      ? String(limited[limited.length - 1].id)
      : complete ? null : lastScannedId ?? null;

  return {
    ok: true,
    value: {
      results: limited,
      count: limited.length,
      first: limited[0] ?? null,
      scanned: textScan?.read ?? scannedRows.length,
      complete,
      hasMore: paging ? nextCursor !== null : truncated || !complete,
      cursor: nextCursor,
      ...(!paging && !byId && !text && !restrictedScan && !joined && rows === scannedRows && memoryPredicates.length === 0
        ? { pushdown: { collection: resolved.physicalCollection, filters: equalityFilters } }
        : {}),
    },
  };
}

/**
 * A junção pelo pai (#128): os PAIS que atendem, pela mesma consulta — o mesmo leitor, a mesma divisão entre
 * banco e memória, os mesmos campos derivados —, e depois só os filhos deles, `atPath in [ids]` em lotes.
 *
 * `null` devolve a consulta à varredura de sempre: os pais não couberam no teto da consulta deles, ou são
 * mais que `PARENT_JOIN_MAX_PARENTS` — com tantos, o filtro do pai não separa quase nada, e a varredura
 * custa menos que os lotes. A resposta não muda; só deixa de ser mais barata.
 */
const readThroughParent = async (
  join: ParentJoin,
  ctx: SchemaContext,
  scope: RecordQueryScope,
  deps: WorkflowQueryDeps,
  limits: WorkflowQueryLimits,
  tenantId: string,
  childCollection: string,
  childFilters: readonly WorkflowEqualityFilter[],
): Promise<ChildScan | null> => {
  if (!resolveQueryTable(join.hop.targetCollection, ctx)) return null;
  const cap = PARENT_JOIN_MAX_PARENTS;
  const parents = await runRecordQuery(
    {
      table: join.hop.targetCollection,
      where: join.predicates.map((predicate, index) => ({ path: join.parentPaths[index], op: predicate.op, value: predicate.value })),
      limit: cap + 1,
      projections: [],
    },
    join.predicates.map((predicate) => predicate.resolvedValue),
    scope,
    deps,
    { maxScan: limits.maxScan, maxResults: cap + 1 },
    { withoutParentJoin: true },
  );
  if (!parents.ok || !parents.value.complete || parents.value.results.length > cap) return null;
  const parentIds = parents.value.results.map((record) => String(record.id));
  if (parentIds.length === 0) return { rows: [], complete: true };
  // O `in` dos pais ocupa o único `in` da consulta; o do filho, e uma igualdade sobre a mesma referência,
  // voltam para a memória — que confere todo predicado de novo.
  return readChildrenOfParents(
    deps.queryRepository,
    tenantId,
    childCollection,
    childFilters.filter((filter) => filter.op !== 'in' && filter.path !== join.hop.atPath),
    join.hop.atPath,
    parentIds,
    limits.maxScan,
  );
};
