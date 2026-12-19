import { useActionRunGate } from '../recordActions/useActionRunGate';
import { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { useEnsureReferencedRecords } from '../useEnsureReferencedRecords';
import { useServerRecordSearch } from '../useServerRecordSearch';
import { useRecordRoot } from '../useRecordRoot';
import { useRecordQuery } from '../../../stores/useRecordQuery';
import { planRecordListQuery, RECORD_LIST_PAGE_SIZE, recordQueryHasMore } from '../../../domain/services/recordListQuery';
import { listOrderComparator, readListOrder } from '../../../domain/schema/ui/listOrder';
import { RECORD_WINDOW_DEFAULT } from '../../../domain/repositories/IRecordRepository';
import { useRecordDemand } from '../../../stores/useRecordDemand';
import { RECORD_SEARCH_MAX_RESULTS } from '../../../domain/schema/recordSearch';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useRecords } from '../../../stores/useRecords';
import { useWorkspace } from '../../../stores/useWorkspace';
import { useAuthorization } from '../../../stores/useAuthorization';
import { isFieldHiddenOnCard } from '../../../domain/schema/fieldUiScope';
import { useNotification } from '../../../stores/useNotification';
import { useActions } from '../../../stores/useActions';
import { useRecordDialog } from '../../../stores/useRecordDialog';
import { storeEvents, StoreEvents } from '../../../infrastructure/events/StoreEventEmitter';
import type { ActionExprContext } from '../../../domain/schema/actionExpression';
import { actionActiveState, isActionDisabled, isActionHidden } from '../../../domain/schema/actionExpression';
import type { ActionSurface } from '../../../domain/schema/actionExpression';
import { dispatchActionOutcome, localizeActionOutcome } from './useScreenActions';
import { useActionParameterPrompt } from './useActionParameterPrompt';
import type { ActionParameterPromptController } from './useActionParameterPrompt';
import { useCustomFieldListing } from '../../hooks/useCustomFieldListing';
import { useRecordIdentityText } from './useRecordIdentityText';
import type { CustomFieldCardItem } from '../../hooks/useCustomFieldListing';
import { buildNewTabKey, buildViewTabKey, buildCloneTabKey, buildChildNewTabKey, recordTabKeyOf } from '../../../shared/constants/dynamicScreenKeys';
import { readValueByPath, recordExpressionValues, resolveRecordImageUrl, resolveRecordTitle, sortFieldsByOrder } from '../../../domain/services/customFieldValues';
import { isBoundScreen, screenDataCollection } from '../../../domain/services/screenDataCollection';
import { parentLinkRequired, parentLockRelation, pointsToParent } from '../../../domain/services/parentLock';
import type { ParentLockField } from '../../../domain/services/parentLock';
import { collectionPermissionId, tagPermissionId } from '../../../domain/schema/access';
import { screenForDisplay, useEntityFormFields, useResolvedFields } from '../useEntityFormFields';
import { useExprViewer } from '../useExprViewer';
import { useActionReferences } from '../useActionReferences';
import { useSchemaContext } from '../useSchemaContext';
import { useRecordActions } from '../recordActions/useRecordActions';
import { inScreenOrder } from '../recordActions/screenOrder';
import type { RecordActionHost } from '../recordActions/recordActionHost';
import { deriveListRows } from '../deriveEntitySchema';
import { consumeNavigationIntent, subscribeNavigationIntent } from '../../../infrastructure/navigation/navigationIntent';
import type { ActionDefinition, ActionStatusCode, CustomFieldValue, EntityRecord, ScreenDefinition, Tag } from '../../../domain/entities';
import type { TagStoreAdapter } from '../../components/ui/TagManager';
import type { FilterDef, FilterToken } from '../../components/ui/CompositeFilter';
import { useTagAdapter, useTagCollection } from './useTagAdapter';
import { useTags } from '../../../stores/useTags';

import { useT, useLabel } from '../i18n/useT';
import { LocalizedError } from '../../../domain/errors/LocalizedError';
import { readEditWindow } from '../../../domain/schema/editWindow';
import {
  OPEN_RECORD_LOCK_STATUS,
  composeRecordLockStatus,
  parentIdOf,
  recordLockParentOfScreen,
  recordLockParts,
} from '../../../domain/schema/recordLock';
import type { RecordLockParts } from '../../../domain/schema/recordLock';
import { useEditWindowClock } from './useEditWindow';
import { useParentRecordImport } from './useParentRecordImport';
import type { RecordListImport } from './useParentRecordImport';
import { useContainerImportParent } from './useContainerImportParent';

const STATUS_TONE: Record<ActionStatusCode, 'success' | 'warning' | 'error'> = {
  SUCCESS: 'success',
  WARNING: 'warning',
  ERROR: 'error',
};

export interface RecordCardAction {
  key: string;
  title: string;
  danger?: boolean;
  disabled?: boolean;
  /** Estado do interruptor, quando a ação declara `activeWhen` — o mesmo que o cabeçalho do registro mostra. */
  active?: boolean;
  /** Presente nas ações customizadas — a view resolve pelo registro de ícones das telas. */
  iconKey?: string;
  /**
   * Os nomes pelos quais um cartão declarado (`cardTemplate`) escolhe esta ação: a chave da ação da
   * plataforma, ou o id, a `key` e o `sourceId` da ação do escritório — os dois últimos são os que
   * sobrevivem a instalar o mesmo pacote noutro escritório.
   */
  refs: string[];
  onClick: () => void;
}

/** Registro pai quando a listagem é a aba de filhos de um registro. */
export interface RecordListParent {
  entityKey: string;
  /**
   * Os campos que prendem a lista: entra o registro em que ALGUM aponta para `recordId` — igualdade
   * num vínculo único, *contém* num `multi`. O primeiro é o que o registro novo nasce preenchendo.
   * Nunca vazio.
   */
  fieldKeys: string[];
  recordId: string;
}

export interface RecordListSource {
  screenKey: string;
  /** Chave dos filtros salvos do CompositeFilter. */
  savedFiltersKey: string;
  parent?: RecordListParent;
  /**
   * Como esta tela ENDEREÇA um registro. Ausente, valem as abas genéricas (`view-dyn:`); uma
   * extensão com editor próprio passa as dela, e as ações de copiar link e duplicar apontam para
   * lá sem que nenhuma delas precise saber que existe uma extensão.
   */
  recordTabKeys?: (recordId: string) => { view: string; clone: string };
  /** Filtros com que a listagem abre. Ver `EntityListOptions.defaultFilterTokens`. */
  defaultFilterTokens?: FilterToken[];
  /** Ordem de `records` e de `filteredRecords`. Ver `EntityListOptions.sortRecords`. */
  sortRecords?: (a: EntityRecord, b: EntityRecord) => number;
  /**
   * A lista não é a que a pessoa navega — a pré-visualização do cartão no Form Design. Ela não
   * consome nem escuta o recado de "abrir já filtrada", que é da listagem de verdade.
   */
  ignoreNavigationIntent?: boolean;
  /** A lista pagina, com filtro no servidor. Ver `RecordListFilterInput.paginate`. */
  paginate?: boolean;
  /**
   * O registro-pai como está GRAVADO, quando a lista é a aba dele. Fora de `parent` de propósito: ali ele
   * entraria na chave da consulta, e cada gravação do pai pediria a lista de novo. É dele que sai a trava
   * de uma tela `fromParent` (#130) sem ler o pai outra vez.
   */
  parentRecord?: Record<string, unknown> | null;
}

export interface RecordListViewModel {
  definition: ScreenDefinition | null;
  /** Coleção dos registros — a chave da tela, ou a coleção alvo quando ela é uma visão. */
  collection: string;
  isAvailable: boolean;
  isLoading: boolean;
  records: EntityRecord[];
  filteredRecords: EntityRecord[];
  /** Há registros além dos trazidos — a rolagem infinita tem o que pedir. */
  hasMore: boolean;
  /** A marca no fim da lista: quando ela entra na tela, a página seguinte é pedida. */
  loadMoreRef: React.RefObject<HTMLDivElement | null>;
  /**
   * O aviso de que, com filtro, a lista mostra só os primeiros que atendem — a ordem é refeita entre
   * os trazidos, e rolar traz mais. Numa lista em ordem própria, que não pagina, o aviso de que ela
   * ordena a janela da coleção cheia. `null` sem filtro ou sem mais a trazer.
   */
  windowNotice: string | null;
  filterTokens: FilterToken[];
  filterDefs: FilterDef[];
  savedFiltersScreenKey: string;
  tags: Tag[];
  setFilterTokens: (tokens: FilterToken[]) => void;
  /**
   * O que esta pessoa pode fazer NESTA coleção. A listagem esconde o que a regra recusaria: oferecer
   * o botão e deixar o servidor negar depois é pedir que alguém descubra o próprio acesso por
   * tentativa e erro.
   *
   * `canRead` é o de fora: sem ele não há lista, e a superfície diz isso em vez de mostrar o vazio
   * que a regra do servidor produz — o menu já não oferece a tela, mas a aba salva e o link ainda a
   * alcançam, e chegar a uma lista vazia sem explicação é o mesmo defeito por outra porta.
   */
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDeleteRecords: boolean;
  openNewRecord: () => void;
  openRecord: (record: EntityRecord) => void;
  getCardItems: (record: EntityRecord) => CustomFieldCardItem[];
  /**
   * O campo some do cartão deste registro — o `hiddenWhen` de quem declara `visibleIn`, com
   * `surface == "card"`. Vale para o bloco de adicionais e para a meta-linha do `listIcon`.
   */
  isCardFieldHidden: (record: EntityRecord, fieldKey: string) => boolean;
  getCardTitle: (record: EntityRecord) => string;
  /** Texto do campo declarado como subtítulo (`subtitleFieldKey`), já resolvido para rótulo. */
  getCardSubtitle: (record: EntityRecord) => string;
  /** Ícone da linha de subtítulo do card, quando o campo declara um. */
  cardSubtitleIconKey: string | null;
  /**
   * O texto de QUALQUER campo da tela, formatado pelo tipo dele (moeda, data, rótulo da opção, nome
   * do registro referenciado) — não só dos marcados para a listagem. Vazio quando o campo não existe
   * ou não tem valor, para quem compõe a própria linha poder simplesmente pulá-lo.
   */
  getFieldText: (record: EntityRecord, fieldKey: string) => string;
  /**
   * A imagem do registro (`imageFieldKey`), que substitui o ícone da tela no avatar do card. Nada
   * declarado, campo vazio ou campo que deixou de ser de arquivo → `null`, e o card volta ao ícone.
   */
  getCardImageUrl: (record: EntityRecord) => string | null;
  getCardActions: (record: EntityRecord) => RecordCardAction[];
  /**
   * Um campo QUALQUER da tela como item de cartão — rótulo de listagem, valor formatado pelo tipo e
   * etiquetas coloridas. `null` quando a tela não tem o campo. `badges: true` pede as etiquetas mesmo
   * num campo sem cor declarada.
   */
  getCardFieldItem: (record: EntityRecord, fieldKey: string, options?: { badges?: boolean }) => CustomFieldCardItem | null;
  /** A cor da opção escolhida num campo de seleção do registro — a faixa de destaque do cartão. */
  getCardAccentColor: (record: EntityRecord, fieldKey: string) => string | undefined;
  /**
   * Avalia um `hiddenWhen` sobre o registro com o MESMO escopo das ações do cartão: a expressão que
   * esconde um botão esconde, escrita igual, um pedaço do cartão.
   */
  isCardNodeHidden: (record: EntityRecord, hiddenWhen: string | undefined) => boolean;
  /** O pedido de parâmetros de uma ação que pergunta antes de executar. Renderizado pelos modais. */
  parameterPrompt: ActionParameterPromptController;
  /**
   * A ação do cartão que PEDE CONFIRMAÇÃO, esperando resposta. O detalhe já honrava
   * `confirmMessage`; o cartão disparava direto — a mesma ação perguntava num lugar e não no outro.
   */
  pendingCardAction: { action: ActionDefinition; record: EntityRecord } | null;
  confirmPendingCardAction: () => void;
  cancelPendingCardAction: () => void;
  tagAdapter: TagStoreAdapter;
  tagManagerRecord: EntityRecord | null;
  closeTagManager: () => void;
  recordToDelete: EntityRecord | null;
  /** O registro a excluir nomeado como o cartão o mostra — é o que o modal de confirmação cita. */
  deleteTitle: string;
  cancelDelete: () => void;
  confirmDelete: () => Promise<void>;
  isDeleting: boolean;
  /**
   * Importar registros de um arquivo PARA ESTA ABA: presente só na lista presa a um pai por UM campo de
   * referência única, e para quem pode importar. A superfície põe o botão e o diálogo; o vínculo com o
   * pai é gravado pelo servidor. `null` na lista própria da tela — lá a importação é da página.
   */
  recordImport: RecordListImport | null;
}

/**
 * Listagem de registros de uma tela customizada, independente de onde aparece: janela própria
 * (`DynamicRecordList`) ou aba de registros filhos dentro do pai (`ChildRecordList`).
 * Com `parent`, a lista é restrita aos filhos daquele registro e o "novo" já nasce vinculado.
 */
export const useRecordListViewModel = (source: RecordListSource): RecordListViewModel => {
  const {
    screenKey, savedFiltersKey, parent, recordTabKeys, defaultFilterTokens, sortRecords, ignoreNavigationIntent, paginate = false,
    parentRecord,
  } = source;
  const { getDefinition, isLoading: definitionsLoading } = useScreenDefinitions();
  const {
    recordsByCollection, knownRecordsByCollection, loadedCollections, updateRecord, deleteRecord, ensureRecords,
  } = useRecords();
  const { openTab } = useWorkspace();
  const { can, effectivePermissions } = useAuthorization();
  const { notify } = useNotification();
  const t = useT('core.records');
  const label = useLabel();
  const { getActionsByIds, runAction } = useActions();
  const viewer = useExprViewer();
  const references = useActionReferences();

  /**
   * Abrir a listagem JÁ FILTRADA: o painel manda ver "prazos vencidos", o cartão de um push manda ver
   * os prazos daquele processo. O recado é endereçado pela CHAVE DA TELA, e quem o deixa não precisa
   * conhecê-la — resolve a coleção e fala com quem a descreve (`useOpenScreenList`).
   *
   * São dois caminhos porque são duas situações: a aba que ainda vai abrir recebe o recado guardado
   * (`consume`, na primeira montagem), e a que já está aberta recebe pela assinatura — sem ela, clicar
   * de novo no painel traria a mesma tela com o filtro anterior.
   *
   * O recado é da LISTA da tela, desenhada pela plataforma ou por uma página de código
   * (`useEntityList`). A lista presa a um pai — a aba da tela-filha, a aba contribuída com
   * `useEntityList({ parent })` — não é ela, e não o escuta: aberta num registro em segundo plano, ela
   * recebia o recado pela assinatura, e a lista que o item do menu abria ficava sem ele (#171).
   */
  const takesNavigationIntent = !!screenKey && !ignoreNavigationIntent && !parent;
  const [filterTokens, setFilterTokens] = useState<FilterToken[]>(
    () => (takesNavigationIntent ? consumeNavigationIntent(screenKey) as FilterToken[] | undefined : undefined)
      ?? defaultFilterTokens
      ?? [],
  );
  const [tagManagerRecord, setTagManagerRecord] = useState<EntityRecord | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<EntityRecord | null>(null);
  const [pendingCardAction, setPendingCardAction] = useState<{ action: ActionDefinition; record: EntityRecord } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [runningActionId, setRunningActionId] = useState<string | null>(null);

  useEffect(
    () => (takesNavigationIntent
      ? subscribeNavigationIntent(screenKey, (tokens) => setFilterTokens(tokens as FilterToken[]))
      : undefined),
    [screenKey, takesNavigationIntent],
  );

  const stored = useMemo(() => getDefinition(screenKey) ?? null, [getDefinition, screenKey]);
  const definition = useMemo(() => screenForDisplay(stored, label), [stored, label]);
  const editWindow = useMemo(() => readEditWindow(stored?.editWindow), [stored]);
  const editWindowNow = useEditWindowClock(editWindow !== null);
  const isAvailable = !!definition && definition.origin !== 'builtin' && definition.enabled;

  // Onde os registros vivem. Numa tela BOUND é a coleção de outra entidade — daí toda leitura,
  // gravação, etiqueta e ação abaixo usar `collection`, e não a chave da tela.
  const collection = definition ? screenDataCollection(definition) : screenKey;
  const isBound = !!definition && isBoundScreen(definition);

  // Numa tela ligada a outra coleção, os campos vêm da COLEÇÃO — a declaração dela própria somada à
  // de quem mais a descreva (o registro do kernel enquanto existir, e os ajustes do escritório).
  const boundFields = useEntityFormFields(isBound ? collection : '');
  const schemaContext = useSchemaContext();

  const allFields = useMemo(
    () => (!definition ? [] : isBound ? boundFields.fields : sortFieldsByOrder(definition.fields)),
    [definition, isBound, boundFields.fields],
  );
  const lockFields = useMemo<ParentLockField[]>(
    () => (parent?.fieldKeys ?? []).map((key) => ({ key, field: allFields.find((field) => field.key === key) })),
    [allFields, parent],
  );
  // Na aba do pai presa por UM campo único, todos os registros têm o mesmo valor nele: filtrar ou
  // exibir esse campo não informa nada — o mesmo motivo pelo qual ele não vai ao formulário do filho.
  // Numa lista (`multi`) ou com vários campos, os OUTROS valores informam: quem mais é parte, em que
  // polo esta pessoa está. Ali o campo fica.
  const hiddenLinkKey = lockFields.length === 1 && !lockFields[0].field?.multi ? lockFields[0].key : null;
  const declaredFields = useMemo(
    () => (hiddenLinkKey ? allFields.filter((field) => field.key !== hiddenLinkKey) : allFields),
    [allFields, hiddenLinkKey],
  );
  // Rótulo declarativo resolve NOS DOIS ramos — é dele que saem os filtros e as linhas do cartão, e
  // uma referência crua apareceria no filtro salvo do escritório. Ver `useResolvedFields`.
  const sortedFields = useResolvedFields(declaredFields);

  // Campo que já é meta-linha do card (tem ícone de listagem declarado) não se repete no bloco de
  // campos adicionais — seria a mesma informação duas vezes no cartão.
  const listRowKeys = useMemo(
    () => new Set(deriveListRows(schemaContext, collection).map((row) => row.key)),
    [schemaContext, collection],
  );

  const listing = useCustomFieldListing(sortedFields);

  /**
   * A ordem da lista: a escrita em CÓDIGO pela extensão (`sortRecords`) vence; sem ela, a que a tela
   * DECLARA (`listOrder`). As duas seguem o mesmo caminho daqui para baixo — inclusive o de deixar de
   * paginar por cadastro, que mostraria a página errada de uma lista em outra ordem.
   */
  const declaredOrder = useMemo(() => readListOrder(definition?.listOrder, allFields), [definition, allFields]);
  const recordOrder = useMemo(
    () => sortRecords ?? listOrderComparator<EntityRecord>(declaredOrder),
    [sortRecords, declaredOrder],
  );

  // Sem ordem declarada vale a da coleção (mais recente primeiro). A tela cuja leitura DEPENDE da
  // ordem — uma agenda de prazos se lê do mais próximo ao mais distante — informa a sua, e ela vale
  // nas DUAS listas: `filteredRecords` sai daqui pelo `filter`, que preserva a ordem. Ordenar só a
  // filtrada deixava `records` na ordem da coleção, e duas abas de registro saíram fora de ordem
  // desenhando `records`.
  const tokenMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    filterTokens.forEach((token) => { map[token.key] = token.values; });
    return map;
  }, [filterTokens]);

  /**
   * A consulta da listagem (`planRecordListQuery`): sem filtro, os mais recentes, de página em página;
   * com filtro, uma igualdade no servidor e o resto em memória; na aba do pai, só os filhos dele. A tela
   * que declara a própria ordem continua na janela da coleção, que é o que a ordem dela precisa — salvo
   * quando há uma igualdade para o servidor, que não ordena e por isso serve a ordem refeita aqui (#122).
   *
   * A página volta a uma quando o recorte muda: a chave dele vai junto com o tamanho, e um tamanho de
   * outro recorte não vale para este.
   */
  const filterSignature = useMemo(
    () => JSON.stringify([collection, parent, filterTokens.filter((token) => token.key !== 'search')]),
    [collection, parent, filterTokens],
  );
  const [page, setPage] = useState<{ signature: string; limit: number }>({ signature: '', limit: RECORD_LIST_PAGE_SIZE });
  const pageLimit = page.signature === filterSignature ? page.limit : RECORD_LIST_PAGE_SIZE;
  const querySpec = useMemo(
    () => (definition && collection
      ? planRecordListQuery({ collection, fields: allFields, tokenMap, pageLimit, parent: parent ?? null, hasDeclaredOrder: !!recordOrder, paginate })
      : null),
    [definition, collection, allFields, tokenMap, pageLimit, parent, recordOrder, paginate],
  );
  // A aba de filhos de um registro de outro container lê na raiz DELE (#75): o container de trabalho
  // deixaria a lista vazia, e os filhos existem.
  const parentRoot = useRecordRoot(parent?.entityKey, parent?.recordId, collection);
  const listQuery = useRecordQuery(querySpec, parentRoot);

  // Sem consulta própria, a listagem pede a janela da coleção: sem a tela aberta, ela não é lida.
  const collectionDemand = useMemo(() => (collection && !querySpec ? [collection] : []), [collection, querySpec]);
  useRecordDemand(collectionDemand);
  const sourceRecords = useMemo(
    () => (querySpec ? listQuery.records : recordsByCollection[collection] ?? []),
    [querySpec, listQuery.records, recordsByCollection, collection],
  );
  const recordsLoading = querySpec ? !listQuery.loaded : !!collection && !loadedCollections.has(collection);
  const hasMore = !!querySpec && recordQueryHasMore(querySpec, listQuery.records.length);
  const filtersActive = filterTokens.some((token) => token.key !== 'search' && token.values.some((value) => value !== ''));
  // A aba do pai é um recorte também — invisível, mas recorte: a ordem é refeita entre os trazidos.
  // A lista em ordem própria fica na janela da coleção, que não rola para trás: cheia, a ordem é a dos
  // mais recentes cadastrados, e só a busca — que vai ao servidor — alcança os anteriores.
  const orderedWindowFull = !querySpec && !!recordOrder && sourceRecords.length >= RECORD_WINDOW_DEFAULT;
  // O filtro que fica na janela (o que o servidor não sabe fazer) diz que olhou só ela: sem isso, o
  // vazio entre os 500 mais recentes se lia como vazio na coleção (#122).
  const windowNotice = (filtersActive || !!parent) && hasMore
    ? t(filtersActive ? 'list.filter.window' : 'list.window', { count: listQuery.records.length })
    : orderedWindowFull
      ? t(filtersActive ? 'list.order.filter.window' : 'list.order.window', { count: sourceRecords.length })
      : null;

  const loadMore = useCallback(() => {
    setPage({ signature: filterSignature, limit: pageLimit + RECORD_LIST_PAGE_SIZE });
  }, [filterSignature, pageLimit]);

  // A rolagem infinita: a marca no fim da lista, quando aparece na tela, pede a página seguinte. Ela só
  // existe enquanto há mais — e some enquanto a página pedida não chega, que é o que impede pedir duas.
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!hasMore || !target || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: '400px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  const records = useMemo(() => {
    const all = sourceRecords;
    const locked = parent ? all.filter((record) => pointsToParent(record, parent.fieldKeys, parent.recordId)) : all;
    return recordOrder ? [...locked].sort(recordOrder) : locked;
  }, [sourceRecords, parent, recordOrder]);

  // A trava de cada registro (#130), pela MESMA conta do formulário (`recordLockParts`): o cartão tinha a
  // dele, que não via o pai, e oferecia Excluir na linha da fatura lançada. O pai de uma tela `fromParent`
  // vem, na aba dele, do registro aberto; fora dela, é lido uma vez por id, como o nome de uma referência.
  const lockParent = useMemo(() => recordLockParentOfScreen(stored), [stored]);
  const lockParentCollection = lockParent?.collection ?? null;
  const tabIsLockParent = !!parent && !!lockParent && parent.entityKey === lockParent.collection;
  const tabParentRecord = tabIsLockParent ? parentRecord ?? null : null;
  const lockParentIds = useMemo(() => {
    if (!lockParent) return [];
    const ids = new Set<string>();
    for (const record of records) {
      const id = parentIdOf(record as unknown as Record<string, unknown>, lockParent.field);
      if (id) ids.add(id);
    }
    if (parent && tabIsLockParent) ids.add(parent.recordId);
    if (parent && tabParentRecord) ids.delete(parent.recordId);
    return [...ids].sort();
  }, [lockParent, records, parent, tabIsLockParent, tabParentRecord]);
  useEffect(() => {
    if (lockParentCollection && lockParentIds.length > 0) ensureRecords(lockParentCollection, lockParentIds);
  }, [ensureRecords, lockParentCollection, lockParentIds]);
  const lockParentRecords = useMemo(() => {
    const byId = new Map<string, Record<string, unknown>>();
    if (!lockParentCollection) return byId;
    for (const record of knownRecordsByCollection[lockParentCollection] ?? []) {
      byId.set(record.id, record as unknown as Record<string, unknown>);
    }
    if (parent && tabParentRecord) byId.set(parent.recordId, tabParentRecord);
    return byId;
  }, [lockParentCollection, knownRecordsByCollection, parent, tabParentRecord]);
  const parentLockDeclaration = lockParentCollection ? getDefinition(lockParentCollection)?.lock : undefined;
  // O registro NOVO da aba nasce preso pelo primeiro campo: se é o campo do pai da trava, a trava vale já.
  const newRecordParentLink = useMemo<Record<string, unknown> | null>(
    () => (parent && lockParent && tabIsLockParent && parent.fieldKeys[0] === lockParent.field
      ? { [lockParent.field]: parent.recordId }
      : null),
    [parent, lockParent, tabIsLockParent],
  );
  /** `null` é o registro novo da aba. */
  const lockPartsOf = useCallback((record: EntityRecord | null): RecordLockParts => {
    const asStored = record as unknown as Record<string, unknown> | null;
    const parentId = lockParent ? parentIdOf(record ? asStored : newRecordParentLink, lockParent.field) : null;
    return recordLockParts({
      screen: stored,
      stored: asStored,
      isNew: record === null,
      parent: lockParent ? { lock: parentLockDeclaration, record: parentId ? lockParentRecords.get(parentId) : null } : null,
      now: editWindowNow,
    });
  }, [stored, lockParent, newRecordParentLink, parentLockDeclaration, lockParentRecords, editWindowNow]);
  const newRecordLock = useMemo(() => composeRecordLockStatus(lockPartsOf(null)), [lockPartsOf]);


  const tagCollection = useTagCollection(collection, definition?.tagCollection);
  const tags = useTags().getTags(tagCollection);

  const tagOptions = useMemo<FilterDef['options']>(() =>
    tags.map((t) => ({ value: t.id, label: t.name, color: t.color })),
    [tags],
  );

  const filterDefs = useMemo<FilterDef[]>(() => [
    { key: 'search', label: t('core.ui/filter.search'), type: 'text', placeholder: t('core.ui/action.search') },
    ...((tagOptions ?? []).length > 0 ? [{ key: 'tag', label: t('core.ui/tags.title'), type: 'select' as const, options: tagOptions }] : []),
    ...listing.filterDefs,
  ], [tagOptions, listing.filterDefs, t]);

  /**
   * A busca livre procura também no SERVIDOR, pelos termos que o backend grava: o registro fora dos
   * 500 carregados, e o achado por um campo pesquisável que a varredura em memória não lê como a
   * busca lê (o número sem pontuação, o começo do nome de uma parte).
   */
  const searchText = tokenMap['search']?.[0] ?? '';
  const searchCollections = useMemo(() => (searchText.trim() ? [collection] : []), [searchText, collection]);
  const serverSearch = useServerRecordSearch(searchText, searchCollections, RECORD_SEARCH_MAX_RESULTS, parentRoot);

  const filteredRecords = useMemo(() => {
    const searchQ = searchText.toLowerCase();
    const tagFilter = tokenMap['tag'] ?? [];
    const passesOtherFilters = (record: EntityRecord): boolean => {
      if (tagFilter.length > 0 && !tagFilter.some((tid) => record.tagIds?.includes(tid))) return false;
      return listing.matchesFilters(record, tokenMap);
    };
    const local = records.filter((record) => {
      if (searchQ && !listing.searchText(record).includes(searchQ) && !serverSearch.matches.has(`${record.collection}/${record.id}`)) {
        return false;
      }
      return passesOtherFilters(record);
    });
    // O que o servidor achou fora da janela passa pelos MESMOS filtros e pelo mesmo vínculo com o pai:
    // a busca acrescenta registros, não fura o recorte que a pessoa montou.
    const loaded = new Set(sourceRecords.map((record) => record.id));
    const outside = serverSearch.results.filter((record) =>
      !loaded.has(record.id)
      && (!parent || pointsToParent(record, parent.fieldKeys, parent.recordId))
      && passesOtherFilters(record));
    if (outside.length === 0) return local;
    const merged = [...local, ...outside];
    return recordOrder ? merged.sort(recordOrder) : merged;
  }, [records, sourceRecords, parent, recordOrder, tokenMap, searchText, serverSearch, listing]);

  useEnsureReferencedRecords(filteredRecords, allFields);

  const isCardFieldHidden = useCallback((record: EntityRecord, fieldKey: string): boolean => {
    const field = sortedFields.find((candidate) => candidate.key === fieldKey);
    return !!field && isFieldHiddenOnCard(field, recordExpressionValues(sortedFields, record), {
      permissions: effectivePermissions,
      entity: collection,
    });
  }, [sortedFields, effectivePermissions, collection]);

  const getCardItems = useCallback(
    (record: EntityRecord): CustomFieldCardItem[] =>
      listing
        .cardItems(record)
        .filter((item) => item.key !== definition?.titleFieldKey && !listRowKeys.has(item.key))
        .filter((item) => !isCardFieldHidden(record, item.key)),
    [listing, definition, listRowKeys, isCardFieldHidden],
  );

  const subtitleField = useMemo(
    () => sortedFields.find((field) => field.key === definition?.subtitleFieldKey) ?? null,
    [sortedFields, definition],
  );

  const identity = useRecordIdentityText(definition, sortedFields, listing.displayValue);

  const getCardTitle = useCallback(
    (record: EntityRecord): string =>
      label(identity.titleOf(record) || resolveRecordTitle(record, definition?.titleFieldKey ?? '')),
    [identity, definition, label],
  );

  const getCardSubtitle = useCallback(
    (record: EntityRecord): string => identity.subtitleOf(record),
    [identity],
  );

  const getFieldText = useCallback(
    (record: EntityRecord, fieldKey: string): string => {
      const field = sortedFields.find((candidate) => candidate.key === fieldKey);
      if (!field) return '';
      const value = readValueByPath(record, field.key);
      if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) return '';
      return listing.displayValue(record, field);
    },
    [sortedFields, listing],
  );

  const getCardImageUrl = useCallback(
    (record: EntityRecord): string | null =>
      resolveRecordImageUrl(record, sortedFields, definition?.imageFieldKey),
    [sortedFields, definition],
  );

  // O registro novo nasce preso pelo PRIMEIRO campo da trava — com vários, é o que quem declarou
  // pôs à frente.
  const openNewRecord = useCallback(
    () => openTab(parent
      ? buildChildNewTabKey(
          screenKey,
          parent.entityKey,
          parent.recordId,
          parent.fieldKeys[0] === definition?.parentFieldKey ? undefined : parent.fieldKeys[0],
        )
      : buildNewTabKey(screenKey)),
    [openTab, screenKey, parent, definition],
  );
  const openRecord = useCallback(
    (record: EntityRecord) => openTab(buildViewTabKey(screenKey, record.id)),
    [openTab, screenKey],
  );

  const onClone = useCallback(
    (record: EntityRecord) => openTab(buildCloneTabKey(screenKey, record.id)),
    [openTab, screenKey],
  );

  const recordActions = useRecordActions();
  const { open: openRecordDialog } = useRecordDialog();

  /**
   * O que o kernel entrega a uma ação de registro. Estreito de propósito: o comando não enxerga
   * store nem repositório, só o registro e as operações que a tela sabe executar.
   */
  const buildActionHost = useCallback((record: EntityRecord): RecordActionHost => ({
    record,
    collection,
    screenKey,
    surface: parent ? 'parentTab' : 'list',
    parent: parent
      ? { fieldKeys: parent.fieldKeys, recordId: parent.recordId, required: parentLinkRequired(record, lockFields, parent.recordId) }
      : null,
    // O endereço do registro é o que a TELA declara (`recordTabPrefix`), e não a aba genérica: a
    // notícia se lê em `news-read:`, e era esse link que "copiar link" tinha de pôr na área de
    // transferência. O host da lista pode sobrepor (`recordTabKeys`) quando a extensão endereça
    // diferente do que a tela declara.
    recordTabKey: recordTabKeys?.(record.id).view ?? recordTabKeyOf(definition, screenKey, record.id),
    cloneTabKey: recordTabKeys?.(record.id).clone ?? buildCloneTabKey(screenKey, record.id),
    openTab,
    notify,
    patchRecord: (patch) => updateRecord(collection, record.id, patch),
    copyText: (text) => navigator.clipboard.writeText(text),
    openTagManager: () => setTagManagerRecord(record),
    requestDelete: () => setRecordToDelete(record),
    openDialog: (component) => openRecordDialog({ component, props: { record, collection, screenKey } }),
    t,
  }), [collection, screenKey, definition, parent, lockFields, openTab, notify, updateRecord, recordTabKeys, openRecordDialog, t]);

  const missingToRun = useActionRunGate();
  const cardActionDefs = useMemo(
    () => getActionsByIds(definition?.cardActionIds ?? []).filter((action) => missingToRun(action) === null),
    [getActionsByIds, definition, missingToRun],
  );

  const parameterPrompt = useActionParameterPrompt();

  const runCardAction = useCallback(async (
    action: ActionDefinition,
    record: EntityRecord,
    params?: Record<string, unknown>,
  ) => {
    setRunningActionId(action.id);
    try {
      // Ação que executa um COMANDO do sistema não vai ao servidor: é uma operação de tela, e roda
      // pelo mesmo host das ações embutidas.
      if (action.command) {
        const resolved = recordActions.find((candidate) => candidate.metadata.key === action.command);
        if (!resolved) {
          notify(t('action.missing-command', { title: action.title }), 'error');
          return;
        }
        await resolved.run(buildActionHost(record));
        return;
      }
      const response = await runAction({
        actionId: action.id,
        source: collection,
        context: record,
        recordId: record.id,
        isNew: false,
        params,
      });
      if (response.error || !response.outcome) {
        notify(response.error ? label(response.error, response.errorParams) : t('action.run-failed'), 'error');
        return;
      }
      const outcome = localizeActionOutcome(response.outcome, label);
      const { status } = outcome;
      if (status.message) notify(status.message, STATUS_TONE[status.code]);

      await dispatchActionOutcome(outcome, record as Record<string, CustomFieldValue>, {
        save: (override) => updateRecord(collection, record.id, override ?? record),
        clone: () => onClone(record),
        remove: () => setRecordToDelete(record),
        refresh: () => storeEvents.emit(StoreEvents.RECORDS_UPDATED),
      });
    } catch (error) {
      console.error('[useRecordListViewModel action]', error);
      notify(t('action.run-failed'), 'error');
    } finally {
      setRunningActionId(null);
    }
  }, [runAction, collection, notify, updateRecord, onClone, recordActions, buildActionHost, t, label]);

  /**
   * Pergunta os parâmetros, se a ação os declara, e dispara. Extraído porque agora DOIS caminhos
   * chegam aqui: o clique direto e a confirmação.
   */
  const askAndRunCardAction = useCallback((
    action: ActionDefinition,
    record: EntityRecord,
    exprContext: ActionExprContext,
  ) => {
    const asked = parameterPrompt.request(
      action,
      exprContext,
      (params) => void runCardAction(action, record, params),
    );
    if (!asked) void runCardAction(action, record);
  }, [parameterPrompt, runCardAction]);

  const cardExprContext = useCallback((record: EntityRecord): ActionExprContext => ({
    values: recordExpressionValues(sortedFields, record),
    record,
    isNew: false,
    isDirty: false,
    permissions: effectivePermissions,
    entity: collection,
    // Onde a ação está sendo desenhada, e o que o registro é para o pai da aba. É o que permite
    // uma extensão esconder a própria ação dentro da aba de outro registro — e o que decide se a
    // ação destrutiva apaga o registro ou só o desliga do pai. Por REGISTRO: preso por vários campos
    // ou por um `multi`, um vínculo obrigatório pode ficar vazio num e não no outro.
    surface: (parent ? 'parentTab' : 'list') as ActionSurface,
    relation: !parent || !definition ? 'none' : parentLockRelation(definition, record, lockFields, parent.recordId),
    user: viewer,
    references,
    lock: composeRecordLockStatus(lockPartsOf(record)),
  }), [sortedFields, effectivePermissions, collection, parent, definition, lockFields, viewer, references, lockPartsOf]);

  const confirmPendingCardAction = useCallback(() => {
    if (!pendingCardAction) return;
    const { action, record } = pendingCardAction;
    setPendingCardAction(null);
    askAndRunCardAction(action, record, cardExprContext(record));
  }, [pendingCardAction, askAndRunCardAction, cardExprContext]);

  const cancelPendingCardAction = useCallback(() => setPendingCardAction(null), []);

  const getCardActions = useCallback((record: EntityRecord): RecordCardAction[] => {
    const exprContext = cardExprContext(record);

    // As ações que a tela habilitou, resolvidas pelo SLOT e na ordem que ela configurou: `delete`
    // traz excluir e desvincular, e o `hiddenWhen` de cada uma decide qual o usuário vê. O kernel
    // não conhece nenhuma pelo nome.
    // O portão de admin cede à declaração da tela: onde a autoria é a posse (`authorCanDelete`),
    // quem escreveu enxerga a ação sobre o que escreveu. Espelha o `firestore.rules` — a UI não
    // oferece o que o servidor recusaria, nem esconde o que ele aceita.
    const isAuthorOfRecord = !!definition?.authorCanDelete && record.createdBy === viewer.id;
    // As travas cortam por cima da permissão, pelo mesmo marcador (#130): o gesto que pede `update` some
    // no registro travado, o que pede `delete` some quando a trava recusa excluir, e o que pede `create` a
    // partir DESTE registro — duplicar — some quando a cópia nasceria sob o pai travado ou a trava diz
    // `clone: false`. É a resposta que a regra do Firestore daria, e a que as expressões leem como `lock`.
    const lockStatus = exprContext.lock ?? OPEN_RECORD_LOCK_STATUS;
    const closedByLock = (permission: string | undefined): boolean => {
      if (permission === 'delete') return !lockStatus.canDelete;
      if (permission === 'update') return lockStatus.locked;
      if (permission === 'create') return !lockStatus.canClone;
      return false;
    };
    // Etiquetar é classificar: a trava por estado e a do pai o deixam passar; a janela fechada, não.
    const tagsClosedByWindow = lockPartsOf(record).window?.locked ?? false;
    const native = inScreenOrder(recordActions, definition?.listActions ?? [])
      .filter((action) => !action.metadata.requiresRecordPermission
        || can(`${collection}.${action.metadata.requiresRecordPermission}`)
        || (isAuthorOfRecord && action.metadata.requiresRecordPermission === 'delete'))
      .filter((action) => !closedByLock(action.metadata.requiresRecordPermission))
      // Etiquetar grava `tagIds` no registro: pede `update` ou `tag` (#37), e a janela fechada o recusa.
      .filter((action) => !action.metadata.requiresTags
        || (!!definition?.hasTags
          && (can(collectionPermissionId(collection, 'update')) || can(tagPermissionId(collection)))
          && !tagsClosedByWindow))
      .filter((action) => !isActionHidden(action.metadata.hiddenWhen, exprContext))
      .map<RecordCardAction>((action) => ({
        key: action.metadata.key,
        title: label(action.metadata.title),
        danger: action.metadata.danger,
        iconKey: action.metadata.icon,
        refs: [action.metadata.key],
        onClick: () => void action.run(buildActionHost(record)),
      }));
    const custom = cardActionDefs
      .filter((action) => !isActionHidden(action.hiddenWhen, exprContext))
      .map<RecordCardAction>((action) => ({
        key: action.id,
        title: label(action.title),
        danger: action.danger,
        iconKey: action.icon,
        refs: [action.id, action.key, action.sourceId].filter((ref): ref is string => !!ref),
        disabled: runningActionId !== null || parameterPrompt.loading || isActionDisabled(action.disabledWhen, exprContext),
        active: actionActiveState(action.activeWhen, exprContext),
        // Confirmar vem ANTES de perguntar parâmetro: a pergunta "tem certeza?" é sobre o gesto, e
        // abrir um formulário para só depois perguntar se era para fazer inverte a ordem do diálogo.
        onClick: () => {
          if (action.confirmMessage?.trim()) {
            setPendingCardAction({ action, record });
            return;
          }
          askAndRunCardAction(action, record, exprContext);
        },
      }));

    return [...native, ...custom];
  }, [definition, collection, can, cardExprContext, recordActions, buildActionHost, cardActionDefs, viewer, runningActionId, parameterPrompt.loading, askAndRunCardAction, label, lockPartsOf]);

  const getCardFieldItem = useCallback(
    (record: EntityRecord, fieldKey: string, options?: { badges?: boolean }): CustomFieldCardItem | null => {
      const field = sortedFields.find((candidate) => candidate.key === fieldKey);
      return field ? listing.fieldItem(record, field, options) : null;
    },
    [sortedFields, listing],
  );

  const getCardAccentColor = useCallback(
    (record: EntityRecord, fieldKey: string): string | undefined => {
      const field = sortedFields.find((candidate) => candidate.key === fieldKey);
      return field ? listing.optionColor(record, field) : undefined;
    },
    [sortedFields, listing],
  );

  const isCardNodeHidden = useCallback(
    (record: EntityRecord, hiddenWhen: string | undefined): boolean =>
      !!hiddenWhen?.trim() && isActionHidden(hiddenWhen, cardExprContext(record)),
    [cardExprContext],
  );

  const tagIdsOf = useCallback((entityId: string) => records.find((r) => r.id === entityId)?.tagIds ?? [], [records]);
  const setRecordTags = useCallback(
    (entityId: string, tagIds: string[]) => updateRecord(collection, entityId, { tagIds }),
    [updateRecord, collection],
  );
  const tagAdapter = useTagAdapter(collection, tagIdsOf, setRecordTags, definition?.tagCollection);

  const closeTagManager = useCallback(() => setTagManagerRecord(null), []);
  const cancelDelete = useCallback(() => setRecordToDelete(null), []);
  // `recordToDelete.title` é só um campo que se chama assim: vinha vazio em toda tela cujo campo-título
  // tem outra chave, e a pessoa confirmava sem ver o que excluía (#133).
  const deleteTitle = useMemo(
    () => (recordToDelete ? getCardTitle(recordToDelete) : ''),
    [recordToDelete, getCardTitle],
  );

  const confirmDelete = useCallback(async () => {
    if (!recordToDelete) return;
    setIsDeleting(true);
    try {
      await deleteRecord(collection, recordToDelete.id);
      notify(t('record.deleted'), 'success');
      setRecordToDelete(null);
    } catch (err) {
      notify(err instanceof LocalizedError ? label(err.message, err.messageParams) : t('record.delete-failed'), 'error');
    } finally {
      setIsDeleting(false);
    }
  }, [recordToDelete, deleteRecord, collection, notify, t, label]);

  // O "novo" da aba de um pai travado abriria um formulário somente leitura: a trava do pai vale já ali.
  const canCreate = can(collectionPermissionId(collection, 'create')) && !newRecordLock.locked;
  const canUpdate = can(collectionPermissionId(collection, 'update'));
  const containerImport = useContainerImportParent(collection);
  const recordImport = useParentRecordImport({
    collection,
    parent,
    container: containerImport,
    screenTitle: definition ? label(definition.titlePlural) : '',
    isAvailable,
    allowImport: definition?.allowImport === true,
    canCreate,
    // Sob o pai travado, nem criar nem alterar filho passa: a importação na aba dele não é oferecida.
    canUpdate: canUpdate && !newRecordLock.locked,
  });

  return {
    definition,
    collection,
    isAvailable,
    isLoading: definitionsLoading || recordsLoading,
    records,
    filteredRecords,
    hasMore,
    loadMoreRef,
    windowNotice,
    filterTokens,
    filterDefs,
    savedFiltersScreenKey: savedFiltersKey,
    tags,
    setFilterTokens,
    canRead: can(collectionPermissionId(collection, 'read')),
    canCreate,
    canUpdate,
    canDeleteRecords: can(collectionPermissionId(collection, 'delete')),
    openNewRecord,
    openRecord,
    getCardItems,
    isCardFieldHidden,
    getCardTitle,
    getCardSubtitle,
    cardSubtitleIconKey: subtitleField?.listIcon ?? null,
    getFieldText,
    getCardImageUrl,
    getCardActions,
    getCardFieldItem,
    getCardAccentColor,
    isCardNodeHidden,
    parameterPrompt,
    pendingCardAction,
    confirmPendingCardAction,
    cancelPendingCardAction,
    tagAdapter,
    tagManagerRecord,
    closeTagManager,
    recordToDelete,
    deleteTitle,
    cancelDelete,
    confirmDelete,
    isDeleting,
    recordImport,
  };
};
