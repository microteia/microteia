import { RECORD_CREATED_VIA_FIELD, RECORD_UPDATED_VIA_FIELD } from '../../domain/schema/mutationSpec';
import type { RecordWriteVia } from '../../domain/schema/mutationSpec';
import {
  and,
  addDoc,
  collection as firestoreCollection,
  deleteDoc,
  doc,
  documentId,
  getAggregateFromServer,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  or,
  orderBy,
  query,
  serverTimestamp,
  sum,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { Query } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../infrastructure/firebase/config';
import { RECORD_WINDOW_DEFAULT } from '../../domain/repositories/IRecordRepository';
import type { IRecordRepository } from '../../domain/repositories/IRecordRepository';
import type { RecordCountSpec, RecordDayRange, RecordQuerySpec } from '../../domain/services/recordListQuery';
import type { EntityRecord, EntityRecordValues } from '../../domain/entities/EntityRecord';
import type { DeletionActor } from '../../domain/entities';
import { stampDeletionActor } from '../utils/stampDeletionActor';
import { toPlainValues } from '../utils/plainValues';
import type { RecordKeyConflict } from '../utils/recordRulesGate';
import {
  applyRecordRules,
  editWindowFor,
  EditWindowClosedError,
  parentRecordLockFor,
  recordLockFor,
  RecordLockedError,
  loadRecordBaseline,
  makeRecordDeriver,
  planRecordKeysFor,
  RecordKeyConflictError,
  RecordKeyMissingError,
  RecordSequenceParentMissingError,
  recordSequencesFor,
  inheritsVisibility,
  tableHasRecordKeys,
  touchesVisibilityRoot,
  VisibilityRootMissingError,
  visibilityRootStampFor,
} from '../utils/recordRulesGate';
import type { RecordKeyEntry } from '../../domain/schema/recordKeys';
import { changedRecordKeys, editWindowAllowsDelete, editWindowAllowsUpdate } from '../../domain/schema/editWindow';
import {
  parentIdOf,
  parentLockAllowsChange,
  parentRecordLocks,
  recordLockAllowsDelete,
  recordLockAllowsEntry,
  recordLockAllowsUpdate,
  recordLockMessage,
} from '../../domain/schema/recordLock';
import type { ResolvedParentRecordLock } from '../../domain/schema/recordLock';
import {
  isRootVisibilityFilter,
  memberVisibilityClauses,
  VISIBILITY_ROOT_FIELD,
  visibilityRootBatches,
} from '../../domain/schema/memberVisibility';
import type { MemberVisibilityFilter } from '../../domain/schema/memberVisibility';
import {
  diffRecordKeys,
  recordKeyRefs,
  RECORD_KEY_REFS_FIELD,
  RECORD_KEYS_COLLECTION,
  storedRecordKeyRefs,
} from '../../domain/schema/recordKeys';
import { omitSequenceFields, planRecordSequences } from '../../domain/schema/recordSequence';
import {
  matchesSearchTerms,
  pickServerSearchTerm,
  RECORD_SEARCH_FIELD,
  RECORD_SEARCH_MAX_RESULTS,
  RECORD_SEARCH_WINDOW,
  searchQueryTerms,
} from '../../domain/schema/recordSearch';
import { runRecordSequenceTransaction } from '../utils/recordSequenceTransaction';
import { ambientTimeZone } from '../../domain/schema/clockGate';


/** O teto do operador `in` do Firestore. */
const IN_QUERY_LIMIT = 30;

const toDate = (v: unknown): Date => (v instanceof Timestamp ? v.toDate() : (v as Date));

const recordsRef = (tenantId: string, collection: string) =>
  firestoreCollection(db, 'tenants', tenantId, collection);

const keysRef = (tenantId: string) => firestoreCollection(db, 'tenants', tenantId, RECORD_KEYS_COLLECTION);

/**
 * As consultas da listagem. Para quem a visibilidade por registro restringe, elas levam o filtro que a
 * regra prova e perdem o `orderBy`: ordenar pelo servidor pediria um índice composto por disjunção, por
 * campo declarado, e a tela do Form Design não tem como declarar índice. A ordem volta em memória
 * (`newestFirst`), sobre o que a pessoa vê — e o teto da janela vale para o que ela vê, não para a coleção.
 *
 * - Na tela que NOMEIA: uma consulta, com um `==` e um `array-contains` por campo, num `or()`.
 * - Na tela que HERDA (#66): uma consulta por lote de raízes (`visibilityRoot in [...]`), porque a regra
 *   lê cada raiz do `in` e tem teto de documentos por consulta. Sem raiz visível, nenhuma.
 *
 * `null` quando a declaração não nomeia campo nenhum (malformada): não há consulta que a regra aceite,
 * e a pessoa não vê nada.
 */
const listQueries = (
  tenantId: string,
  collection: string,
  visibleTo: MemberVisibilityFilter | null | undefined,
  max: number,
): Query[] | null => {
  if (!visibleTo) return [query(recordsRef(tenantId, collection), orderBy('createdAt', 'desc'), limit(max))];
  if (isRootVisibilityFilter(visibleTo)) {
    return visibilityRootBatches(visibleTo.roots).map((roots) =>
      query(recordsRef(tenantId, collection), where(VISIBILITY_ROOT_FIELD, 'in', roots), limit(max)));
  }
  const clauses = memberVisibilityClauses(visibleTo.spec);
  if (clauses.length === 0) return null;
  return [query(
    recordsRef(tenantId, collection),
    or(...clauses.map((clause) => where(clause.field, clause.op, visibleTo.uid))),
    limit(max),
  )];
};

/** As pontas do intervalo de data. A data é gravada ao meio-dia UTC: o dia inteiro, nas duas pontas, a contém. */
const dayStart = (iso: string): Timestamp => Timestamp.fromDate(new Date(`${iso}T00:00:00.000Z`));
const dayEnd = (iso: string): Timestamp => Timestamp.fromDate(new Date(`${iso}T23:59:59.999Z`));

const rangeConstraints = (range: RecordDayRange | null) => (range
  ? [
    ...(range.from ? [where(range.field, '>=', dayStart(range.from))] : []),
    ...(range.to ? [where(range.field, '<=', dayEnd(range.to))] : []),
  ]
  : []);

const specQuery = (tenantId: string, spec: RecordQuerySpec): Query => {
  const ref = recordsRef(tenantId, spec.collection);
  const clauses = spec.anyOf.map((clause) => where(clause.field, clause.op, clause.value));
  const required = spec.allOf.map((clause) => where(clause.field, clause.op, clause.value));
  const order = spec.orderBy ? [orderBy(spec.orderBy.field, spec.orderBy.dir)] : [];
  // A disjunção (a aba de filhos apontados por mais de um campo) não leva intervalo: o plano nunca
  // junta os dois, porque a combinação pediria índice composto.
  if (clauses.length > 1) return query(ref, and(or(...clauses), ...required), ...order, limit(spec.limit));
  return query(ref, ...clauses, ...required, ...rangeConstraints(spec.range), ...order, limit(spec.limit));
};

const createdMillis = (record: EntityRecord): number =>
  record.createdAt instanceof Date && !Number.isNaN(record.createdAt.getTime()) ? record.createdAt.getTime() : 0;

const newestFirst = (records: EntityRecord[]): EntityRecord[] =>
  [...records].sort((left, right) => createdMillis(right) - createdMillis(left));

const isPermissionDenied = (error: unknown): boolean =>
  (error as { code?: string } | null)?.code === 'permission-denied';

/**
 * O `visibilityRoot` gravado num registro, lido CRU (o mapeado não o traz). O que a pessoa não lê — de
 * uma raiz que ela não vê — volta `null`, como o que não existe: nenhum dos dois serve de fonte nem passa
 * na conferência de mesma raiz.
 */
const storedVisibilityRoot = async (tenantId: string, collection: string, id: string): Promise<string | null> => {
  try {
    const snap = await getDoc(doc(recordsRef(tenantId, collection), id));
    const value = snap.exists() ? snap.data()[VISIBILITY_ROOT_FIELD] : null;
    return typeof value === 'string' && value !== '' ? value : null;
  } catch (error) {
    if (isPermissionDenied(error)) return null;
    throw error;
  }
};

const visibilityLoaders = (tenantId: string) => ({
  source: (collection: string, id: string) => storedVisibilityRoot(tenantId, collection, id),
  roots: async (collection: string, ids: readonly string[]) =>
    new Map(await Promise.all(ids.map(async (id) => [id, await storedVisibilityRoot(tenantId, collection, id)] as const))),
});

/**
 * A GARANTIA está aqui, e ela não é um `read-then-write`.
 *
 * A reserva entra no lote com `setDoc`, e a regra da coleção `recordKeys` só libera `create` — que
 * no Firestore só dispara quando o documento NÃO existe. Escrever sobre uma reserva ocupada é, para
 * a regra, um `update`, e é negado: o lote inteiro falha, atomicamente. Não há janela entre conferir
 * e gravar, e por isso duas gravações no mesmo instante não passam as duas. É o mesmo mecanismo de
 * `/nicknames`, que já vivia no repositório para um caso só.
 *
 * Nada disso pede índice composto: a busca é por id de documento. Foi a razão de preferir a reserva
 * a "consultar antes de gravar", que além de ter corrida obrigaria um índice por chave declarada.
 */
const keyDoc = (tenantId: string, keyId: string) => doc(keysRef(tenantId), keyId);

const reservationData = (collection: string, recordId: string, entry: RecordKeyEntry) => ({
  collection,
  keyName: entry.name,
  recordId,
  values: entry.values,
  createdAt: serverTimestamp(),
});

/**
 * A recusa do lote chega como `permission-denied`, e ela tem DUAS causas possíveis: a reserva já
 * existe (duplicata) ou quem grava não tem a permissão da coleção. Traduzir a segunda como "valor
 * repetido" mandaria a pessoa corrigir um campo que está certo, então a distinção é comprada com
 * uma leitura — e só no caminho de falha, que é onde ela cabe.
 */
const describeDenial = async (
  tenantId: string,
  collection: string,
  recordId: string | null,
  entries: RecordKeyEntry[],
  error: unknown,
): Promise<never> => {
  if ((error as { code?: string } | null)?.code !== 'permission-denied' || entries.length === 0) {
    throw error as Error;
  }
  const taken: RecordKeyConflict[] = [];
  for (const entry of entries) {
    const snap = await getDoc(keyDoc(tenantId, entry.keyId));
    if (!snap.exists()) continue;
    if (recordId !== null && (snap.data() as { recordId?: string }).recordId === recordId) continue;
    taken.push({
      name: entry.name,
      fields: entry.fields,
      values: entry.values,
      ...(entry.message ? { message: entry.message } : {}),
    });
  }
  if (taken.length === 0) throw error as Error;
  throw new RecordKeyConflictError(collection, taken);
};

/**
 * Os campos vêm da raiz do documento, sem desempacotamento. `tenantId` e `collection` são de
 * memória — reconstruídos do caminho lido, nunca gravados.
 *
 * `derive` é o portão de LEITURA (`makeRecordDeriver`), montado uma vez por leitura e não por
 * documento: é aqui que os campos `logic.derive` ganham valor. Sendo este o único ponto por onde um
 * registro entra no front, tudo o que vem depois — lista, card, filtro, ordenação, expressão de
 * ação — os enxerga como enxerga qualquer campo gravado.
 */
/**
 * Os termos de busca ficam no servidor. Trazê-los pesaria centenas de textos por registro na
 * memória, e um registro duplicado a partir de outro os levaria de volta numa gravação que a regra
 * recusa — o campo é do backend.
 */
const withoutSearchTerms = (values: Record<string, unknown>): Record<string, unknown> => {
  if (!(RECORD_SEARCH_FIELD in values)) return values;
  const copy = { ...values };
  delete copy[RECORD_SEARCH_FIELD];
  return copy;
};

/**
 * O que o servidor mantém e o cliente nunca grava como veio: os termos de busca e a raiz carimbada (#66).
 * A raiz é LIDA (o container de trabalho filtra por ela, #74), mas refeita a cada gravação a partir da
 * referência — um registro duplicado de outro não pode levar a raiz do original para uma referência
 * diferente.
 */
const withoutServerFields = (values: Record<string, unknown>): Record<string, unknown> => {
  const copy = withoutSearchTerms(values);
  if (!(VISIBILITY_ROOT_FIELD in copy)) return copy;
  const clean = { ...copy };
  delete clean[VISIBILITY_ROOT_FIELD];
  return clean;
};

const mapRecord = (
  id: string,
  d: Record<string, unknown>,
  tenantId: string,
  collection: string,
  derive: <T extends object>(record: T) => T,
): EntityRecord => derive({
  ...withoutSearchTerms(toPlainValues(d) as Record<string, unknown>),
  id,
  tenantId,
  collection,
  createdAt: toDate(d.createdAt),
  createdBy: (d.createdBy as string | undefined) ?? '',
  createdByName: d.createdByName as string | undefined,
  createdByPhotoURL: d.createdByPhotoURL as string | undefined,
  updatedAt: toDate(d.updatedAt),
  updatedBy: d.updatedBy as string | undefined,
  updatedByName: d.updatedByName as string | undefined,
  updatedByPhotoURL: d.updatedByPhotoURL as string | undefined,
  createdVia: d.createdVia as RecordWriteVia | undefined,
  updatedVia: d.updatedVia as RecordWriteVia | undefined,
});

/**
 * Toda gravação deste repositório é a de uma pessoa no app. O carimbo é dele, e não de quem chama,
 * porque é ele o único ponto por onde um registro sai do front — e a regra do Firestore recusa
 * qualquer outro valor vindo do cliente, de modo que ninguém se passa por agente ou automação.
 */
const RECORD_VIA_UI: RecordWriteVia = 'ui';

/** Metadados de memória nunca chegam ao Firestore. */
const stripIdentity = (data: EntityRecordValues): Record<string, unknown> => {
  const { id, tenantId, collection, createdAt, updatedAt, ...rest } = data as Record<string, unknown>;
  void id;
  void tenantId;
  void collection;
  void createdAt;
  void updatedAt;
  return withoutServerFields(rest);
};

/** A frase da recusa sob o pai travado: a que a tela do filho declara, ou a do kernel. */
const parentLockRefusal = (resolved: ResolvedParentRecordLock): string =>
  resolved.lock.message ?? '@core.records/record-lock.parent-refused';

export class FirebaseRecordRepository implements IRecordRepository {
  async getAll(tenantId: string, collection: string): Promise<EntityRecord[]> {
    const q = query(recordsRef(tenantId, collection), orderBy('createdAt', 'desc'), limit(RECORD_WINDOW_DEFAULT));
    const snap = await getDocs(q);
    const derive = makeRecordDeriver(collection);
    return snap.docs.map((d) => mapRecord(d.id, d.data(), tenantId, collection, derive));
  }

  subscribe(
    tenantId: string,
    collection: string,
    onUpdate: (records: EntityRecord[]) => void,
    onError?: (collection: string, error: Error) => void,
    visibleTo?: MemberVisibilityFilter | null,
    max: number = RECORD_WINDOW_DEFAULT,
  ): () => void {
    const queries = listQueries(tenantId, collection, visibleTo, max);
    if (queries === null || queries.length === 0) {
      onUpdate([]);
      return () => undefined;
    }
    // Cada lote de raízes é uma consulta; a lista é a união delas, que só sai depois que TODAS
    // responderam — entregar a primeira sozinha mostraria uma lista que encolhe e cresce de novo.
    const parts: (EntityRecord[] | undefined)[] = queries.map(() => undefined);
    const unsubscribes = queries.map((q, index) => onSnapshot(
      q,
      (snap) => {
        // O instante nasce a cada snapshot: a lista se refaz quando o dado muda e quando o Store
        // relê ao voltar o foco, e é aí que o valor derivado volta a falar do momento presente.
        const derive = makeRecordDeriver(collection);
        parts[index] = snap.docs.map((d) => mapRecord(d.id, d.data(), tenantId, collection, derive));
        if (parts.some((part) => part === undefined)) return;
        const records = (parts as EntityRecord[][]).flat();
        onUpdate(visibleTo ? newestFirst(records).slice(0, max) : records);
      },
      (error) => {
        console.error(`[RecordRepository] subscribe ${collection}:`, error.message);
        onError?.(collection, error);
      },
    ));
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }

  subscribeQuery(
    tenantId: string,
    spec: RecordQuerySpec,
    onUpdate: (records: EntityRecord[]) => void,
    onError?: (collection: string, error: Error) => void,
  ): () => void {
    return onSnapshot(
      specQuery(tenantId, spec),
      (snap) => {
        const derive = makeRecordDeriver(spec.collection);
        const records = snap.docs.map((d) => mapRecord(d.id, d.data(), tenantId, spec.collection, derive));
        onUpdate(spec.orderBy ? records : newestFirst(records));
      },
      (error) => {
        console.error(`[RecordRepository] subscribeQuery ${spec.collection}:`, error.message);
        onError?.(spec.collection, error);
      },
    );
  }

  /**
   * As consultas de uma agregação (`count()`, `sum()`): as cláusulas e o intervalo, e — para quem a
   * visibilidade restringe — o mesmo filtro da assinatura, que é o que a regra aceita provar. Na tela que
   * herda, uma por lote de raízes, somadas por quem chama. `null` quando nenhuma consulta passaria, e a
   * resposta é zero.
   */
  private aggregateQueries(tenantId: string, spec: RecordCountSpec, visibleTo?: MemberVisibilityFilter | null): Query[] | null {
    const ref = recordsRef(tenantId, spec.collection);
    const required = [
      ...spec.allOf.map((clause) => where(clause.field, clause.op, clause.value)),
      ...rangeConstraints(spec.range),
    ];
    if (!visibleTo) return [query(ref, ...required)];
    if (isRootVisibilityFilter(visibleTo)) {
      const batches = visibilityRootBatches(visibleTo.roots);
      return batches.length === 0 ? null : batches.map((roots) => query(ref, where(VISIBILITY_ROOT_FIELD, 'in', roots), ...required));
    }
    const visibility = memberVisibilityClauses(visibleTo.spec).map((clause) => where(clause.field, clause.op, visibleTo.uid));
    if (visibility.length === 0) return null;
    return [query(ref, and(or(...visibility), ...required))];
  }

  async count(
    tenantId: string,
    spec: RecordCountSpec,
    visibleTo?: MemberVisibilityFilter | null,
  ): Promise<number> {
    const queries = this.aggregateQueries(tenantId, spec, visibleTo);
    if (!queries) return 0;
    const counts = await Promise.all(queries.map(async (counted) => (await getCountFromServer(counted)).data().count));
    return counts.reduce((total, count) => total + count, 0);
  }

  async sum(
    tenantId: string,
    spec: RecordCountSpec,
    field: string,
    visibleTo?: MemberVisibilityFilter | null,
  ): Promise<number> {
    const queries = this.aggregateQueries(tenantId, spec, visibleTo);
    if (!queries) return 0;
    // Sem nenhum registro, o Firestore responde `null`; a soma de nada é zero.
    const totals = await Promise.all(queries.map(async (summed) =>
      (await getAggregateFromServer(summed, { total: sum(field) })).data().total ?? 0));
    return totals.reduce((total, value) => total + value, 0);
  }

  async getById(tenantId: string, collection: string, recordId: string): Promise<EntityRecord | null> {
    const snap = await getDoc(doc(recordsRef(tenantId, collection), recordId));
    if (!snap.exists()) return null;
    return mapRecord(snap.id, snap.data(), tenantId, collection, makeRecordDeriver(collection));
  }

  async getByIds(
    tenantId: string,
    collection: string,
    ids: readonly string[],
    visibleTo?: MemberVisibilityFilter | null,
  ): Promise<EntityRecord[]> {
    const unique = [...new Set(ids.filter((id) => id !== ''))];
    if (unique.length === 0) return [];
    const derive = makeRecordDeriver(collection);
    // A consulta por `in` não carrega o filtro de visibilidade, e a regra recusaria o lote inteiro
    // por um registro só que a pessoa não vê. Restrita, ela lê um a um, e cada recusa só tira aquele.
    if (visibleTo) {
      const snaps = await Promise.all(unique.map(async (id) => {
        try {
          return await getDoc(doc(recordsRef(tenantId, collection), id));
        } catch (error) {
          if (isPermissionDenied(error)) return null;
          throw error;
        }
      }));
      return snaps.flatMap((snap) =>
        snap && snap.exists() ? [mapRecord(snap.id, snap.data(), tenantId, collection, derive)] : []);
    }
    const found: EntityRecord[] = [];
    for (let start = 0; start < unique.length; start += IN_QUERY_LIMIT) {
      const part = unique.slice(start, start + IN_QUERY_LIMIT);
      const snap = await getDocs(query(recordsRef(tenantId, collection), where(documentId(), 'in', part)));
      for (const d of snap.docs) found.push(mapRecord(d.id, d.data(), tenantId, collection, derive));
    }
    return found;
  }

  async search(
    tenantId: string,
    collection: string,
    text: string,
    max: number,
    visibleTo?: MemberVisibilityFilter | null,
  ): Promise<EntityRecord[]> {
    const terms = searchQueryTerms(text);
    const term = pickServerSearchTerm(terms);
    if (!term) return [];
    const cap = Math.min(Math.max(max, 1), RECORD_SEARCH_MAX_RESULTS);
    if (visibleTo) {
      const call = httpsCallable<
        { tenantId: string; collection: string; query: string; limit: number },
        { ids: string[] }
      >(functions, 'searchRecords');
      const { data } = await call({ tenantId, collection, query: text, limit: cap });
      const byId = new Map((await this.getByIds(tenantId, collection, data.ids, visibleTo)).map((record) => [record.id, record]));
      return data.ids.flatMap((id) => byId.get(id) ?? []);
    }
    const snap = await getDocs(query(
      recordsRef(tenantId, collection),
      where(RECORD_SEARCH_FIELD, 'array-contains', term),
      limit(RECORD_SEARCH_WINDOW),
    ));
    const derive = makeRecordDeriver(collection);
    // As palavras que não foram ao servidor são conferidas sobre os termos CRUS — o registro mapeado
    // já não os traz.
    const matched = snap.docs
      .filter((d) => matchesSearchTerms(d.data()[RECORD_SEARCH_FIELD], terms))
      .map((d) => mapRecord(d.id, d.data(), tenantId, collection, derive));
    return newestFirst(matched).slice(0, cap);
  }

  newId(tenantId: string, collection: string): string {
    return doc(recordsRef(tenantId, collection)).id;
  }

  async create(
    tenantId: string,
    collection: string,
    data: EntityRecordValues,
    recordId?: string,
  ): Promise<EntityRecord> {
    const sequences = recordSequencesFor(collection);
    const applied = applyRecordRules(collection, omitSequenceFields(stripIdentity(data), sequences));
    // A raiz vem ANTES das chaves e dos números: o escopo `root` (#72) é delimitado pelo carimbo.
    const loaders = visibilityLoaders(tenantId);
    const stamp = await visibilityRootStampFor(collection, applied, applied, loaders.source, loaders.roots, recordId);
    const ruled = { ...applied, ...stamp };
    // Com `enteredBy`, nenhum cliente cria o registro já no estado travado — nem o Clonar de um lançado.
    const recordLock = recordLockFor(collection);
    if (recordLock && !recordLockAllowsEntry(recordLock.lock, null, ruled, null)) {
      throw new RecordLockedError('@core.records/record-lock.entry-refused');
    }
    const parentLock = parentRecordLockFor(collection);
    if (parentLock && await this.parentLocks(tenantId, parentLock, ruled)) {
      throw new RecordLockedError(parentLockRefusal(parentLock));
    }
    const plan = planRecordKeysFor(collection, ruled);
    if (plan.gaps.length > 0) throw new RecordKeyMissingError(collection, plan.gaps);

    const payload = {
      ...ruled,
      ...(plan.entries.length > 0 ? { [RECORD_KEY_REFS_FIELD]: recordKeyRefs(plan.entries) } : {}),
      [RECORD_CREATED_VIA_FIELD]: RECORD_VIA_UI,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (sequences.length > 0) {
      const numbering = planRecordSequences(sequences, ruled, collection, new Date(), ambientTimeZone());
      if (numbering.gaps.length > 0) throw new RecordSequenceParentMissingError(numbering.gaps);
      const id = recordId ?? this.newId(tenantId, collection);
      let assigned: Record<string, unknown> = {};
      try {
        assigned = await runRecordSequenceTransaction(db, tenantId, numbering.entries, (tx, values) => {
          tx.set(doc(recordsRef(tenantId, collection), id), { ...payload, ...values });
          for (const entry of plan.entries) tx.set(keyDoc(tenantId, entry.keyId), reservationData(collection, id, entry));
        });
      } catch (error) {
        await describeDenial(tenantId, collection, id, plan.entries, error);
      }
      return this.readBack(tenantId, collection, id, { ...ruled, ...assigned });
    }

    // Com id em mãos o documento nasce onde os arquivos dele já foram gravados; sem, o Firestore
    // sorteia como sempre. Uma coleção COM chave sempre tem id antes do lote: a reserva precisa
    // apontar para o registro, e `addDoc` só devolve o id depois de gravar.
    if (plan.entries.length === 0) {
      let ref;
      if (recordId) {
        ref = doc(recordsRef(tenantId, collection), recordId);
        await setDoc(ref, payload);
      } else {
        ref = await addDoc(recordsRef(tenantId, collection), payload);
      }
      return this.readBack(tenantId, collection, ref.id, ruled);
    }

    const id = recordId ?? this.newId(tenantId, collection);
    const batch = writeBatch(db);
    batch.set(doc(recordsRef(tenantId, collection), id), payload);
    for (const entry of plan.entries) batch.set(keyDoc(tenantId, entry.keyId), reservationData(collection, id, entry));
    try {
      await batch.commit();
    } catch (error) {
      await describeDenial(tenantId, collection, id, plan.entries, error);
    }
    return this.readBack(tenantId, collection, id, ruled);
  }

  /**
   * O registro como ficou gravado. Numa tela com visibilidade por registro, quem cria pode nomear
   * OUTRA pessoa — é o encaminhamento —, e a releitura é recusada: o registro existe, só não é dele.
   * Ali a resposta é o que foi enviado, com o relógio local no lugar do do servidor.
   */
  private async readBack(
    tenantId: string,
    collection: string,
    id: string,
    sent: Record<string, unknown>,
  ): Promise<EntityRecord> {
    const ref = doc(recordsRef(tenantId, collection), id);
    const derive = makeRecordDeriver(collection);
    try {
      const snap = await getDoc(ref);
      return mapRecord(id, snap.data() as Record<string, unknown>, tenantId, collection, derive);
    } catch (error) {
      if (!isPermissionDenied(error)) throw error;
      const now = new Date();
      return mapRecord(id, { ...sent, createdAt: now, updatedAt: now }, tenantId, collection, derive);
    }
  }

  async update(
    tenantId: string,
    collection: string,
    recordId: string,
    data: EntityRecordValues,
  ): Promise<void> {
    const hasKeys = tableHasRecordKeys(collection);
    const editWindow = editWindowFor(collection);
    const recordLock = recordLockFor(collection);
    // A coleção com chave precisa do registro inteiro de qualquer jeito: uma chave composta cujo
    // update toca um campo só continua sendo a mesma chave, e planejar sobre o payload parcial
    // reservaria metade dos valores vazios. A janela de edição também: ela pergunta o que MUDA, e
    // quando o registro nasceu. E a trava por estado, que pergunta o estado GRAVADO.
    const parentLock = parentRecordLockFor(collection);
    const baseline = hasKeys || editWindow || recordLock || parentLock
      ? await this.readRaw(tenantId, collection, recordId)
      : await loadRecordBaseline(collection, doc(recordsRef(tenantId, collection), recordId));
    // O número atribuído na criação não muda depois: o formulário reenvia o registro inteiro, e o
    // valor que vem nele — igual ou não — nunca chega ao banco.
    const applied = applyRecordRules(
      collection,
      omitSequenceFields(stripIdentity(data), recordSequencesFor(collection)),
      baseline,
    );
    // Numa tela que herda (#66, #71), o carimbo vai junto de toda alteração: trocar a referência à fonte
    // move o registro, e a regra confere que os dois batem e que quem grava vê a raiz nova. Os campos
    // tocados passam pela conferência de mesma raiz. O registro antigo sem referência continua editável
    // no que não a toca.
    let ruled = applied;
    if (inheritsVisibility(collection)) {
      const raw = baseline ?? await this.readRaw(tenantId, collection, recordId);
      const loaders = visibilityLoaders(tenantId);
      try {
        const stamp = await visibilityRootStampFor(
          collection,
          { ...raw, ...(applied as Record<string, unknown>) },
          applied as Record<string, unknown>,
          loaders.source,
          loaders.roots,
          recordId,
        );
        ruled = { ...applied, ...stamp };
      } catch (error) {
        if (!(error instanceof VisibilityRootMissingError) || touchesVisibilityRoot(collection, applied as Record<string, unknown>)) throw error;
      }
    }

    if (editWindow && baseline) {
      const allowed = editWindowAllowsUpdate(editWindow.spec, baseline.createdAt, new Date(), {
        changedKeys: changedRecordKeys(baseline, ruled as Record<string, unknown>),
        memberWritableFields: editWindow.memberWritableFields,
      });
      if (!allowed) throw new EditWindowClosedError(editWindow.spec.minutes, 'update');
    }

    // Nenhum cliente grava por cima da trava — a saída declarada (`unlockedBy`) é de automação, que grava
    // pelo servidor. Conferir aqui só antecipa, com a frase da tela, a recusa que a regra daria.
    if (recordLock && baseline && !recordLockAllowsUpdate(recordLock.lock, baseline, {
      changedKeys: changedRecordKeys(baseline, ruled as Record<string, unknown>),
      memberWritableFields: recordLock.memberWritableFields,
    })) {
      throw new RecordLockedError(recordLockMessage(recordLock.lock, '@core.records/record-lock.update-refused'));
    }
    if (recordLock && baseline
      && !recordLockAllowsEntry(recordLock.lock, baseline, { ...baseline, ...(ruled as Record<string, unknown>) }, null)) {
      throw new RecordLockedError('@core.records/record-lock.entry-refused');
    }
    if (parentLock && baseline) {
      const next = { ...baseline, ...(ruled as Record<string, unknown>) };
      const changedKeys = changedRecordKeys(baseline, ruled as Record<string, unknown>);
      const exempt = parentLockAllowsChange(parentLock.lock, { changedKeys, memberWritableFields: parentLock.memberWritableFields });
      const moves = parentIdOf(next, parentLock.parent?.field) !== parentIdOf(baseline, parentLock.parent?.field);
      if ((!exempt && await this.parentLocks(tenantId, parentLock, baseline))
        || (moves && await this.parentLocks(tenantId, parentLock, next))) {
        throw new RecordLockedError(parentLockRefusal(parentLock));
      }
    }

    if (!hasKeys) {
      await updateDoc(doc(recordsRef(tenantId, collection), recordId), {
        ...ruled,
        [RECORD_UPDATED_VIA_FIELD]: RECORD_VIA_UI,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const plan = planRecordKeysFor(collection, ruled, baseline);
    if (plan.gaps.length > 0) throw new RecordKeyMissingError(collection, plan.gaps);
    const diff = diffRecordKeys(plan, storedRecordKeyRefs(baseline));

    const batch = writeBatch(db);
    batch.update(doc(recordsRef(tenantId, collection), recordId), {
      ...ruled,
      [RECORD_KEY_REFS_FIELD]: diff.refs,
      [RECORD_UPDATED_VIA_FIELD]: RECORD_VIA_UI,
      updatedAt: serverTimestamp(),
    });
    // Soltar antes de criar é o que permite trocar o valor de uma chave e voltar atrás na mesma
    // sessão. A reserva cujo valor NÃO mudou não é solta nem recriada: sair e voltar abriria uma
    // janela em que o valor está livre para outro registro.
    for (const keyId of diff.release) batch.delete(keyDoc(tenantId, keyId));
    for (const entry of diff.create) batch.set(keyDoc(tenantId, entry.keyId), reservationData(collection, recordId, entry));
    try {
      await batch.commit();
    } catch (error) {
      await describeDenial(tenantId, collection, recordId, diff.create, error);
    }
  }

  /**
   * O pai que `record` aponta está travado? A declaração malformada do filho trava sempre — como na
   * regra. Lê o registro-pai só quando há pai a ler.
   */
  private async parentLocks(
    tenantId: string,
    resolved: ResolvedParentRecordLock,
    record: Record<string, unknown>,
  ): Promise<boolean> {
    if (resolved.lock.malformed) return true;
    const parentId = parentIdOf(record, resolved.parent?.field);
    if (!resolved.parent || !parentId || !resolved.parentLock) return false;
    return parentRecordLocks(resolved.parentLock, await this.readRaw(tenantId, resolved.parent.collection, parentId));
  }

  private async readRaw(
    tenantId: string,
    collection: string,
    recordId: string,
  ): Promise<Record<string, unknown> | undefined> {
    const snap = await getDoc(doc(recordsRef(tenantId, collection), recordId));
    return snap.exists() ? (snap.data() as Record<string, unknown>) : undefined;
  }

  /**
   * Recusa a exclusão que a janela de edição ou a trava por estado travam, ANTES de qualquer escrita. Existe separado de
   * `delete` porque a cascata do caso de uso apaga anotações e documentos primeiro: conferir só no
   * fim deixaria a prova sem os anexos dela.
   */
  async ensureDeletable(tenantId: string, collection: string, recordId: string): Promise<void> {
    const editWindow = editWindowFor(collection);
    const recordLock = recordLockFor(collection);
    const parentLock = parentRecordLockFor(collection);
    const windowLocksDelete = !!editWindow && editWindow.spec.delete === true;
    const lockLocksDelete = !!recordLock && recordLock.lock.spec.delete === true;
    if (!windowLocksDelete && !lockLocksDelete && !parentLock) return;
    const raw = await this.readRaw(tenantId, collection, recordId);
    if (!raw) return;
    if (parentLock && await this.parentLocks(tenantId, parentLock, raw)) {
      throw new RecordLockedError(parentLockRefusal(parentLock));
    }
    if (editWindow && windowLocksDelete && !editWindowAllowsDelete(editWindow.spec, raw.createdAt, new Date())) {
      throw new EditWindowClosedError(editWindow.spec.minutes, 'delete');
    }
    if (recordLock && !recordLockAllowsDelete(recordLock.lock, raw)) {
      throw new RecordLockedError(recordLockMessage(recordLock.lock, '@core.records/record-lock.delete-refused'));
    }
  }

  async delete(
    tenantId: string,
    collection: string,
    recordId: string,
    actor: DeletionActor,
  ): Promise<void> {
    await this.ensureDeletable(tenantId, collection, recordId);
    const ref = doc(recordsRef(tenantId, collection), recordId);
    await stampDeletionActor(ref, actor);
    if (!tableHasRecordKeys(collection)) {
      await deleteDoc(ref);
      return;
    }
    // As reservas saem no MESMO lote do registro: soltas antes, o valor ficaria livre enquanto o
    // registro ainda existe; soltas depois, uma falha entre as duas escritas prenderia o valor para
    // sempre num registro que não está mais lá.
    const refs = storedRecordKeyRefs(await this.readRaw(tenantId, collection, recordId));
    const batch = writeBatch(db);
    batch.delete(ref);
    for (const keyId of Object.values(refs)) batch.delete(keyDoc(tenantId, keyId));
    await batch.commit();
  }

  /**
   * Numa tela com visibilidade por registro, quem não supervisiona não tem como saber se a coleção está
   * vazia — a consulta sem filtro é recusada. A resposta, então, é SIM: quem pergunta isto é a exclusão
   * da tela, e excluir a tela de uma coleção que talvez tenha registros é o que ela existe para impedir.
   */
  async hasRecords(tenantId: string, collection: string): Promise<boolean> {
    try {
      const snap = await getDocs(query(recordsRef(tenantId, collection), limit(1)));
      return !snap.empty;
    } catch (error) {
      if (isPermissionDenied(error)) return true;
      throw error;
    }
  }
}
