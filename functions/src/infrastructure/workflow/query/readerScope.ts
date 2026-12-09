import type { IWorkflowQueryRepository, WorkflowEqualityFilter, WorkflowQueryPage, WorkflowQueryRow } from '../../../domain/repositories/IWorkflowQueryRepository';
import type { IWorkflowRecordFetcher } from '../../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaContext } from '../../../domain/schema/pathResolver';
import type { GoverningVisibility, MemberVisibilitySpec, RecordReader } from '../../../domain/schema/memberVisibility';
import {
  containerCeilingOf,
  readerSeesAll,
  readerSeesRecords,
  readerSeesWholeCollection,
  VISIBILITY_ROOT_FIELD,
  visibilityLookupOf,
} from '../../../domain/schema/memberVisibility';
import { compareDocumentIds } from './documentIdOrder';

/**
 * A leitura do servidor quando ela é ENTREGUE a uma pessoa — o agente, o relatório, o documento.
 *
 * O Admin SDK passa por cima do `firestore.rules`, e por isso a visibilidade por registro
 * (`memberVisibility`) só vale aqui se for aplicada aqui. São duas peças, e as duas devolvem o que já
 * recebiam quando não há leitor (a automação) ou quando ele supervisiona: nada muda para quem não usa
 * a declaração.
 */

/**
 * O fetcher que não entrega o registro que o leitor não vê. O registro apontado por uma referência
 * volta como AUSENTE — o mesmo de uma referência a um registro excluído —, e a leitura por id também.
 * É o que impede o relatório de projetar `resposta.texto` de uma resposta alheia, ou o documento de
 * listar o filho que a regra esconde.
 */
export const readerFetcher = (
  fetcher: IWorkflowRecordFetcher,
  ctx: SchemaContext,
  reader: RecordReader | null | undefined,
): IWorkflowRecordFetcher => {
  if (!reader) return fetcher;
  return {
    fetchByIds: async (tenantId, collection, ids) => {
      const fetched = await fetcher.fetchByIds(tenantId, collection, ids);
      const entries = [...fetched]
        .filter((entry): entry is [string, Record<string, unknown>] => entry[1] !== null)
        .map(([id, data]) => ({ id, data }));
      const visible = new Set((await visibleRowsOf(fetcher, ctx, reader, tenantId, collection, entries)).map((row) => row.id));
      return new Map([...fetched].map(([id, data]) => [id, data && visible.has(id) ? data : null]));
    },
  };
};

/**
 * Dos registros já lidos, só os que o leitor vê — a mesma conferência da leitura por id, para quem leu sem
 * perguntar ao banco pelo leitor: a junção pelo pai (#128) lê os filhos pelos ids dos pais, e o único `in`
 * da consulta já é o dos pais.
 *
 * A raiz de quem herda (#66) é lida pelo fetcher CRU: é a pergunta da regra sobre a raiz, não uma entrega
 * dela a quem lê.
 */
export const visibleRowsOf = async (
  fetcher: IWorkflowRecordFetcher,
  ctx: SchemaContext,
  reader: RecordReader,
  tenantId: string,
  collection: string,
  rows: readonly WorkflowQueryRow[],
): Promise<WorkflowQueryRow[]> => {
  const lookup = visibilityLookupOf(ctx);
  if (readerSeesWholeCollection(lookup, collection, reader)) return [...rows];
  const sees = await readerSeesRecords(
    lookup,
    collection,
    reader,
    rows.map((row) => row.data),
    (rootCollection, rootIds) => fetcher.fetchByIds(tenantId, rootCollection, [...rootIds]),
    rows.map((row) => row.id),
  );
  return rows.filter((_, index) => sees[index]);
};

export interface ReaderScan {
  rows: WorkflowQueryRow[];
  /** Nenhuma das consultas bateu no teto, e a união coube nele. */
  complete: boolean;
}

/**
 * A varredura de quem a visibilidade restringe: só o que o NOMEIA, consultado no banco — e não a
 * coleção inteira filtrada depois, que, numa coleção maior que o teto, esconderia da pessoa os
 * próprios registros.
 *
 * Por campo declarado, duas consultas, ambas servidas pelos índices de campo único que toda coleção
 * ganha: `campo == uid` junto dos filtros de igualdade (igualdades se juntam sem índice composto), e
 * `campo array-contains uid` SOZINHO (ao lado de outro filtro pediria um índice que ninguém tem como
 * criar). Os filtros de igualdade que a segunda não levou são conferidos em memória por quem chama —
 * como já faz a leitura por id.
 *
 * As duas formas, e não a que o campo declara hoje, pelo motivo de `memberVisibilityClauses`: um campo
 * que passou de simples a `multi` guarda texto nos registros antigos e lista nos novos.
 */
export const scanVisibleRows = async (
  queryRepository: IWorkflowQueryRepository,
  tenantId: string,
  collection: string,
  equalityFilters: WorkflowEqualityFilter[],
  spec: MemberVisibilitySpec,
  uid: string,
  maxScan: number,
  page?: WorkflowQueryPage,
): Promise<ReaderScan> => {
  const scans = await Promise.all(spec.userFields.flatMap((field) => [
    queryRepository.queryByEquality(tenantId, collection, [...equalityFilters, { path: field, value: uid }], maxScan, page),
    queryRepository.queryByEquality(tenantId, collection, [{ path: field, value: uid, op: 'array-contains' }], maxScan, page),
  ]));

  const byId = new Map<string, WorkflowQueryRow>();
  for (const row of scans.flat()) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  const union = [...byId.values()];
  if (page) return pagedUnion(scans, union, maxScan);
  return {
    rows: union.slice(0, maxScan),
    complete: scans.every((scan) => scan.length < maxScan) && union.length <= maxScan,
  };
};

/** O teto do `in` do Firestore — no servidor, sem regra, o lote é o do banco. */
export const ROOT_IN_CHUNK = 30;

export interface VisibleRoots {
  ids: string[];
  /** A varredura das raízes não bateu no teto. */
  complete: boolean;
}

/**
 * As raízes que o leitor vê numa coleção que herda (#66): as que o nomeiam — ou, para quem supervisiona,
 * as do teto de containers dele —, sempre estreitadas pelo teto (#74). É a primeira etapa de
 * `scanReaderRows`, e é também o que o relatório de rollup separado por raiz pergunta (#103): os grupos que
 * ele entrega são os destas raízes.
 *
 * Só para quem NÃO vê a coleção inteira (`readerSeesWholeCollection`): o supervisor sem teto não tem uma
 * lista de raízes, tem todas.
 */
export const visibleRootIds = async (
  queryRepository: IWorkflowQueryRepository,
  tenantId: string,
  governing: GoverningVisibility,
  reader: RecordReader,
  maxScan: number,
): Promise<VisibleRoots> => {
  const ceiling = containerCeilingOf(governing, reader);
  if (readerSeesAll(governing.spec, governing.collection, reader.permissions)) {
    return { ids: ceiling ? [...ceiling] : [], complete: true };
  }
  const roots = await scanVisibleRows(queryRepository, tenantId, governing.collection, [], governing.spec, reader.uid, maxScan);
  return { ids: roots.rows.map((row) => row.id).filter((id) => ceiling === null || ceiling.includes(id)), complete: roots.complete };
};

/** Os ids em lotes do tamanho do `in`. */
export const rootChunks = (ids: readonly string[]): string[][] => {
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += ROOT_IN_CHUNK) chunks.push(ids.slice(index, index + ROOT_IN_CHUNK));
  return chunks;
};

/**
 * A varredura de quem a visibilidade restringe, pela declaração que GOVERNA a coleção: a dela, ou a da
 * raiz (#66). Na que herda, são duas etapas: as raízes que nomeiam o leitor (a mesma varredura de
 * `scanVisibleRows`, na coleção raiz) e os registros que apontam alguma delas, `visibilityRoot in [...]`
 * em lotes junto dos filtros de igualdade. `complete` só é verdadeiro quando nenhuma das duas bateu no
 * teto — com raízes demais, o leitor recebe o que coube, dito como parcial.
 */
export const scanReaderRows = async (
  queryRepository: IWorkflowQueryRepository,
  tenantId: string,
  collection: string,
  equalityFilters: WorkflowEqualityFilter[],
  governing: GoverningVisibility,
  reader: RecordReader,
  maxScan: number,
  page?: WorkflowQueryPage,
): Promise<ReaderScan> => {
  // O teto de containers (#74) estreita o que a pessoa vê; a supervisão não o supera.
  const ceiling = containerCeilingOf(governing, reader);
  const seesAll = readerSeesAll(governing.spec, governing.collection, reader.permissions);
  if (!governing.root) {
    const scan = seesAll
      ? { rows: await queryRepository.queryByEquality(tenantId, collection, equalityFilters, maxScan, page), complete: false }
      : await scanVisibleRows(queryRepository, tenantId, collection, equalityFilters, governing.spec, reader.uid, maxScan, page);
    if (ceiling === null) return seesAll ? { rows: scan.rows, complete: scan.rows.length < maxScan } : scan;
    return { rows: scan.rows.filter((row) => ceiling.includes(row.id)), complete: seesAll ? scan.rows.length < maxScan : scan.complete };
  }
  const visible = await visibleRootIds(queryRepository, tenantId, governing, reader, maxScan);
  const ids = visible.ids;
  if (ids.length === 0) return { rows: [], complete: visible.complete };
  const scans = await Promise.all(rootChunks(ids).map((chunk) => queryRepository.queryByEquality(
    tenantId,
    collection,
    [...equalityFilters, { path: VISIBILITY_ROOT_FIELD, value: chunk, op: 'in' }],
    maxScan,
    page,
  )));
  const byId = new Map<string, WorkflowQueryRow>();
  for (const row of scans.flat()) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  const union = [...byId.values()];
  const scanned = page ? pagedUnion(scans, union, maxScan) : {
    rows: union.slice(0, maxScan),
    complete: scans.every((scan) => scan.length < maxScan) && union.length <= maxScan,
  };
  return { rows: scanned.rows, complete: scanned.complete && visible.complete };
};

/**
 * A união em ordem de id, cortada onde todas as varreduras ainda respondem.
 *
 * Cada varredura que bateu no teto só garante o que vai até o ÚLTIMO id que ela trouxe; depois dele,
 * pode haver registro dela que não veio. O corte é o menor desses ids: até ali a união é exata, e o
 * cursor da página seguinte começa depois do último registro que ficou — sem pular nenhum.
 */
const pagedUnion = (scans: WorkflowQueryRow[][], union: WorkflowQueryRow[], maxScan: number): ReaderScan => {
  const bounds = scans
    .filter((scan) => scan.length >= maxScan)
    .map((scan) => scan[scan.length - 1].id)
    .sort(compareDocumentIds);
  const bound = bounds[0];
  const ordered = union
    .filter((row) => bound === undefined || compareDocumentIds(row.id, bound) <= 0)
    .sort((left, right) => compareDocumentIds(left.id, right.id));
  return {
    rows: ordered.slice(0, maxScan),
    complete: bound === undefined && ordered.length <= maxScan,
  };
};
