import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { IScreenDefinitionProvider } from '../../domain/repositories/IScreenDefinitionProvider';
import type { IWorkflowQueryRepository } from '../../domain/repositories/IWorkflowQueryRepository';
import type {
  DatasetLink,
  IDocumentRecordReader,
  RecordReadOutcome,
} from '../../domain/repositories/IDocumentGenerationPorts';
import type { DocumentTemplateDataset } from '../../domain/schema/document/documentTemplate';
import {
  DOCUMENT_DATASET_MAX_ROWS,
  DOCUMENT_DATASET_MAX_SCAN,
  datasetOrder,
} from '../../domain/schema/document/documentTemplate';
import type { QueryOrderBy, QuerySpec } from '../../domain/schema/querySpec';
import { resolveQueryTable } from '../../domain/schema/querySpec';
import { parsePath, resolvePath } from '../../domain/schema/pathResolver';
import type { PathRoot, SchemaContext } from '../../domain/schema/pathResolver';
import { applyDerivedFields, collectDerivedFieldKeys } from '../../domain/schema/recordRules';
import { withAmbientTimeZone } from '../../domain/schema/clockGate';
import { withAmbientBusinessCalendars } from '../../domain/schema/time/businessDaysGate';
import type { BusinessCalendarSet } from '../../domain/schema/time/businessDays';
import {
  DEFAULT_WORKFLOW_QUERY_LIMITS,
  applyDeterministicOrdering,
  hydrateRecords,
  runRecordQuery,
} from '../workflow/query/runWorkflowQuery';
import type { RecordQueryOptions, RecordQueryScope, WorkflowQueryDeps } from '../workflow/query/runWorkflowQuery';
import { readerFetcher, rootChunks } from '../workflow/query/readerScope';
import { parentJoinOf } from '../workflow/query/parentJoin';
import type { JoinablePredicate } from '../workflow/query/parentJoin';
import type { ResolvedDatasetCondition } from '../../domain/schema/document/datasetConditions';
import type { RecordReader } from '../../domain/schema/memberVisibility';
import type { FirestoreIndexSpec } from '../../domain/schema/plugin/backendRequirement';
import { logger } from 'firebase-functions/v2';

/**
 * O tamanho da página quando a lista passa do teto de uma consulta (o arquivo de leiaute, #47). Cada
 * página é uma consulta de igualdade com cursor pelo id — a mesma do `page` da automação —, e por isso
 * não pede índice composto: a ordem declarada é aplicada depois, sobre a lista inteira.
 */
const PAGE_SIZE = 500;

/**
 * Só os caminhos que resolvem A PARTIR DESTA raiz. Dentro de um laço a gramática não sabe se um nome
 * é do item ou do registro de fora, e pede aos dois lados; a consulta valida as projeções e recusaria
 * a lista inteira por causa de um nome que era do pai.
 */
const reachable = (ctx: SchemaContext, root: PathRoot, paths: readonly string[]): string[] =>
  paths.filter((path) => resolvePath(ctx, root, parsePath(path)).valid);

/** A condição como predicado de consulta, com o valor já resolvido como literal. */
const whereOf = (conditions: readonly ResolvedDatasetCondition[]): QuerySpec['where'] =>
  conditions.map((condition) => ({
    path: condition.path,
    op: condition.op,
    ...(condition.value === undefined ? {} : { value: { kind: 'Literal' as const, value: condition.value } }),
  }));

/** A âncora no PRÓPRIO filho: a igualdade sobre um campo dele, que desce ao banco sozinha (plano 1). */
const isOwnAnchor = (condition: ResolvedDatasetCondition): boolean =>
  condition.op === 'eq' && condition.value !== undefined && !condition.path.includes('.');

/** A âncora através de uma referência: a igualdade sobre um campo do pai (plano 2). */
const isParentAnchor = (condition: ResolvedDatasetCondition): boolean =>
  condition.op === 'eq' && condition.value !== undefined && condition.path.split('.').length === 2;

/**
 * Por onde a lista é lida. Decide a âncora LIGADA AO REGISTRO (`{ field }`): é ela que escolhe os itens
 * deste documento. `kind = 'debit'` é igualdade sobre campo próprio, mas leria os débitos de todos os
 * registros; com `entry.company = { field }` ao lado, a empresa do registro escolhe pelo pai. Um literal só
 * ancora quando nenhuma condição do registro ancora.
 */
const readsThroughParent = (conditions: readonly ResolvedDatasetCondition[]): boolean => {
  const own = conditions.filter(isOwnAnchor);
  const parent = conditions.filter(isParentAnchor);
  if (own.some((condition) => condition.fromRecord)) return false;
  if (parent.some((condition) => condition.fromRecord)) return true;
  return own.length === 0 && parent.length > 0;
};

/**
 * As condições que passam pela referência da âncora, prontas para ler os pais. A âncora vai na frente — a
 * do registro antes da literal: `parentJoinOf` agrupa pela referência do primeiro predicado que atravessa
 * uma, e é a dela que escolhe.
 * `null` devolve a lista à varredura de sempre — com o teto de leitura, nunca uma lista pela metade.
 */
const parentJoinFor = (ctx: SchemaContext, collection: string, conditions: readonly ResolvedDatasetCondition[]) => {
  const table = resolveQueryTable(collection, ctx);
  if (!table) return null;
  const rank = (condition: ResolvedDatasetCondition) => (isParentAnchor(condition) ? (condition.fromRecord ? 2 : 1) : 0);
  const ordered = [...conditions].sort((left, right) => rank(right) - rank(left));
  const predicates: JoinablePredicate[] = whereOf(ordered).map((predicate, index) => ({ ...predicate, resolvedValue: ordered[index].value }));
  const resolutions = new Map(predicates.map((predicate) => [predicate, resolvePath(ctx, table.root, parsePath(predicate.path))]));
  const derived = collectDerivedFieldKeys(ctx, collection);
  return parentJoinOf(
    predicates,
    (predicate) => resolutions.get(predicate) as ReturnType<typeof resolvePath>,
    (path) => derived.has(path.split('.')[0]),
  );
};

/**
 * TODAS as páginas de uma consulta, acumuladas em `rows`. O que se VARRE soma em `budget`, que a lista
 * inteira divide — os pais e os filhos de uma lista ancorada no pai contam juntos (#134) —, e passar do
 * teto de leitura é recusa, nunca um arquivo com parte da lista. `ceiling` nulo é a lista curta: lida
 * inteira e cortada por quem chamou; senão, passar dele também recusa.
 */
const readPages = async (
  dataset: DocumentTemplateDataset,
  spec: QuerySpec,
  values: unknown[],
  scope: RecordQueryScope,
  deps: WorkflowQueryDeps,
  budget: { scanned: number },
  rows: Record<string, unknown>[],
  ceiling: number | null,
  options: RecordQueryOptions = {},
): Promise<{ ok: false; error: string; errorParams?: Record<string, string> } | null> => {
  let after: string | null = null;
  do {
    const page = await runRecordQuery(
      spec,
      values,
      scope,
      deps,
      { maxScan: PAGE_SIZE, maxResults: PAGE_SIZE },
      { ...options, pageAfter: after ?? undefined },
    );
    if (!page.ok) return page;
    rows.push(...page.value.results);
    budget.scanned += page.value.scanned;
    if (budget.scanned > DOCUMENT_DATASET_MAX_SCAN) {
      return {
        ok: false,
        error: '@core.documents/render.dataset-scan-too-large',
        errorParams: { name: dataset.name, max: String(DOCUMENT_DATASET_MAX_SCAN) },
      };
    }
    if (ceiling !== null && rows.length > ceiling) {
      return {
        ok: false,
        error: '@core.documents/render.dataset-too-large',
        errorParams: { name: dataset.name, max: String(ceiling) },
      };
    }
    after = page.value.cursor ?? null;
  } while (after !== null);
  return null;
};

/**
 * A leitura do documento pelo mesmo caminho das automações: a hidratação por caminho, a derivação na
 * leitura e, para os filhos, a consulta inteira (`runRecordQuery`). Um campo derivado aparece no
 * documento com o valor de HOJE, como aparece na tela.
 */
export class WorkflowDocumentRecordReader implements IDocumentRecordReader {
  constructor(
    private readonly fetcher: IWorkflowRecordFetcher,
    private readonly screens: IScreenDefinitionProvider,
    private readonly queryRepository: IWorkflowQueryRepository,
    /** Os índices compostos que as extensões instaladas declaram (#147); ausente, nenhum. */
    private readonly indexesOf?: (tenantId: string) => Promise<readonly FirestoreIndexSpec[]>,
  ) {}

  async record(
    tenantId: string,
    collection: string,
    recordId: string,
    paths: readonly string[],
    timeZone: string,
    businessCalendars?: BusinessCalendarSet | null,
    reader?: RecordReader | null,
  ): Promise<RecordReadOutcome<Record<string, unknown> | null>> {
    const ctx = await this.screens.getSchemaContext(tenantId);
    const table = resolveQueryTable(collection, ctx);
    if (!table) return { ok: false, error: '@core.automation/mutation.table.unknown', errorParams: { table: collection } };
    if (!recordId) return { ok: true, value: null };

    const fetcher = readerFetcher(this.fetcher, ctx, reader);
    const fetched = await fetcher.fetchByIds(tenantId, table.physicalCollection, [recordId]);
    const data = fetched.get(recordId);
    if (!data) return { ok: true, value: null };

    const [hydrated] = await hydrateRecords(
      [{ id: recordId, data }],
      table.root,
      ctx,
      reachable(ctx, table.root, paths),
      tenantId,
      fetcher,
    );
    if (collectDerivedFieldKeys(ctx, collection).size === 0) return { ok: true, value: hydrated };

    const at = new Date();
    return {
      ok: true,
      value: withAmbientBusinessCalendars(businessCalendars, () =>
        withAmbientTimeZone(timeZone, () => applyDerivedFields(ctx, collection, hydrated, at)),
      ),
    };
  }

  async children(
    tenantId: string,
    dataset: DocumentTemplateDataset,
    link: DatasetLink,
    paths: readonly string[],
    timeZone: string,
    businessCalendars?: BusinessCalendarSet | null,
    reader?: RecordReader | null,
    ceiling: number = DOCUMENT_DATASET_MAX_ROWS,
  ): Promise<RecordReadOutcome<Record<string, unknown>[]>> {
    const parentId = link.recordId;
    const ctx = await this.screens.getSchemaContext(tenantId);
    const table = resolveQueryTable(dataset.from, ctx);
    if (!table) return { ok: false, error: '@core.automation/mutation.table.unknown', errorParams: { table: dataset.from } };

    const orderBy = datasetOrder(dataset);
    const limit = Math.min(Math.max(dataset.limit ?? ceiling, 1), ceiling);
    const projections = reachable(ctx, table.root, paths);
    const scope: RecordQueryScope = { tenantId, timeZone, reader, ...(businessCalendars !== undefined ? { businessCalendars } : {}) };
    const deps: WorkflowQueryDeps = { queryRepository: this.queryRepository, fetcher: this.fetcher, screenProvider: this.screens };

    // Com condições (#134), a lista é lida INTEIRA, em páginas, e só então ordenada e cortada: o teto de
    // uma consulta conta o que ela varre, e com parte dos filtros em memória ele cortaria a lista sem
    // dizer. A lista curta fica com os primeiros `limit`; a longa, acima do teto, é recusada.
    if (link.conditions) {
      const conditions = link.conditions;
      const rowCeiling = ceiling > DOCUMENT_DATASET_MAX_ROWS ? ceiling : null;
      // Sem igualdade própria, a âncora passa pelo pai (#134, fase 2): os pais primeiro, os filhos deles depois.
      const join = readsThroughParent(conditions) ? parentJoinFor(ctx, dataset.from, conditions) : null;
      const read = (declaredIndexes: readonly FirestoreIndexSpec[]) => (join
        ? this.childrenOfParents(dataset, join, conditions, orderBy, projections, scope, deps, rowCeiling, { declaredIndexes })
        : this.everyChild(
          dataset,
          whereOf(conditions),
          conditions.map((condition) => condition.value),
          orderBy,
          projections,
          scope,
          deps,
          rowCeiling,
          { declaredIndexes },
        ));
      const indexes = (await this.indexesOf?.(tenantId)) ?? [];
      let all: RecordReadOutcome<Record<string, unknown>[]>;
      try {
        all = await read(indexes);
      } catch (error) {
        // Declarado não é existir (#147): o índice pode estar sendo construído, ou o backend da extensão
        // ainda não foi aplicado no projeto. A leitura de sempre dá a mesma lista — só lê mais.
        if (indexes.length === 0) throw error;
        logger.warn('document.dataset.index-fallback', { tenantId, list: dataset.name, from: dataset.from, error: String(error) });
        all = await read([]);
      }
      if (!all.ok) return all;
      const ordered = orderBy.length > 0 ? applyDeterministicOrdering(all.value, orderBy) : all.value;
      return { ok: true, value: ordered.slice(0, limit) };
    }

    const via = dataset.via ?? '';
    const where: QuerySpec['where'] = [{ path: via, op: 'eq', value: { kind: 'Literal', value: parentId } }];
    if (ceiling <= DOCUMENT_DATASET_MAX_ROWS) {
      const outcome = await runRecordQuery(
        { table: dataset.from, where, ...(orderBy.length > 0 ? { orderBy } : {}), limit, projections },
        [parentId],
        scope,
        deps,
        DEFAULT_WORKFLOW_QUERY_LIMITS,
        { deterministicOrder: true },
      );
      if (!outcome.ok) return outcome;
      return { ok: true, value: outcome.value.results };
    }

    const all = await this.everyChild(dataset, where, [parentId], orderBy, projections, scope, deps, ceiling);
    if (!all.ok) return all;
    const ordered = orderBy.length > 0 ? applyDeterministicOrdering(all.value, orderBy) : all.value;
    return { ok: true, value: ordered.slice(0, limit) };
  }

  /**
   * TODOS os filhos, página a página. A ordem declarada só pode ser aplicada sobre a lista inteira —
   * a página segue o id, e o `limit` com ordem decide QUAIS entram —, e por isso o teto vale para o
   * que existe, não para o que o modelo pede: passar dele é recusa, não um arquivo pela metade.
   * `ceiling` nulo é a lista curta com condições: lida inteira, e cortada por quem chamou.
   *
   * O que a leitura VARRE tem o seu próprio teto (#134): com condições em memória, varrer muito para
   * achar pouco é o custo que cresce com o histórico, e ele não pode crescer sem limite nem aviso.
   */
  private async everyChild(
    dataset: DocumentTemplateDataset,
    where: QuerySpec['where'],
    values: unknown[],
    orderBy: QueryOrderBy[],
    projections: string[],
    scope: RecordQueryScope,
    deps: WorkflowQueryDeps,
    ceiling: number | null,
    options: RecordQueryOptions = {},
  ): Promise<RecordReadOutcome<Record<string, unknown>[]>> {
    const spec: QuerySpec = {
      table: dataset.from,
      where,
      limit: PAGE_SIZE,
      projections: [...new Set([...projections, ...orderBy.map((order) => order.path)])],
      page: {},
    };
    const rows: Record<string, unknown>[] = [];
    const failure = await readPages(dataset, spec, values, scope, deps, { scanned: 0 }, rows, ceiling, options);
    return failure ?? { ok: true, value: rows };
  }

  /**
   * A lista ancorada no PAI (#134, fase 2): os pais que atendem às condições que passam pela referência —
   * a âncora e as demais igualdades descem juntas ao banco, as faixas ficam em memória —, lidos como o
   * leitor e INTEIROS, em páginas; depois os filhos deles, `referência in [30 ids]`, também em páginas.
   *
   * Não é a junção do relatório (#128), que desiste acima de 600 pais e volta à varredura: aqui a lista
   * tem de sair completa ou ser recusada, e o teto de leitura vale para os dois níveis somados.
   *
   * As condições respondidas pelos pais não são conferidas de novo nos filhos: os pais já foram lidos
   * como o leitor, e conferir de novo leria cada pai mais uma vez. O filho cujo pai o leitor não vê não
   * entra, porque o pai não está entre os ids; o filho que ele próprio não vê sai depois da leitura.
   */
  private async childrenOfParents(
    dataset: DocumentTemplateDataset,
    join: NonNullable<ReturnType<typeof parentJoinOf>>,
    conditions: readonly ResolvedDatasetCondition[],
    orderBy: QueryOrderBy[],
    projections: string[],
    scope: RecordQueryScope,
    deps: WorkflowQueryDeps,
    ceiling: number | null,
    options: RecordQueryOptions = {},
  ): Promise<RecordReadOutcome<Record<string, unknown>[]>> {
    const budget = { scanned: 0 };
    const parents: Record<string, unknown>[] = [];
    const parentSpec: QuerySpec = {
      table: join.hop.targetCollection,
      where: join.predicates.map((predicate, index) => ({ path: join.parentPaths[index], op: predicate.op, value: predicate.value })),
      limit: PAGE_SIZE,
      projections: [],
      page: {},
    };
    const parentFailure = await readPages(
      dataset,
      parentSpec,
      join.predicates.map((predicate) => predicate.resolvedValue),
      scope,
      deps,
      budget,
      parents,
      null,
      { ...options, withoutParentJoin: true },
    );
    if (parentFailure) return parentFailure;

    const answered = new Set(join.predicates.map((predicate) => predicate.path));
    const rest = conditions.filter((condition) => !answered.has(condition.path));
    const childSpec = (ids: string[]): QuerySpec => ({
      table: dataset.from,
      // O `in` dos pais primeiro: só um `in` desce por consulta, e é ele que limita a leitura.
      where: [{ path: join.hop.atPath, op: 'in', value: { kind: 'Literal', value: ids } }, ...whereOf(rest)],
      limit: PAGE_SIZE,
      projections: [...new Set([...projections, ...orderBy.map((order) => order.path)])],
      page: {},
    });
    const rows: Record<string, unknown>[] = [];
    for (const ids of rootChunks(parents.map((parent) => String(parent.id)))) {
      const failure = await readPages(
        dataset,
        childSpec(ids),
        [ids, ...rest.map((condition) => condition.value)],
        scope,
        deps,
        budget,
        rows,
        ceiling,
        { ...options, visibleAfterRead: true },
      );
      if (failure) return failure;
    }
    return { ok: true, value: rows };
  }
}
