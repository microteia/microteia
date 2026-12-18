import { useCallback, useEffect, useMemo } from 'react';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useRecords } from '../../../stores/useRecords';
import { useRecordDemand } from '../../../stores/useRecordDemand';
import { useWorkingContainer } from '../../../stores/useWorkingContainer';
import { directContainerField, readMemberVisibility, VISIBILITY_ROOT_FIELD, visibilityRootOf } from '../../../domain/schema/memberVisibility';
import { hideFieldInForm } from '../../../domain/schema/fieldVisibility';
import { useTenant } from '../../../stores/useTenant';
import { useAuthorization } from '../../../stores/useAuthorization';
import { PERMISSION_DOCUMENT_TYPES_MANAGE, annotatePermissionId, attachPermissionId, tagPermissionId } from '../../../domain/schema/access';
import { useAuth } from '../../../stores/useAuth';
import { useDI } from '../../../infrastructure/di/useDI';
import { makeGetRecordByIdUseCase } from '../../../domain/usecases/records/GetRecordByIdUseCase';
import {
  buildCloneTabKey,
  buildEntityViewTabKey,
  parseDynamicTabKey,
  recordTabKeyOf,
} from '../../../shared/constants/dynamicScreenKeys';
import {
  buildInitialFormValues,
  formValuesToStoredValues,
  readRecordText,
  resolveRecordImageUrl,
  resolveRecordTitle,
  sortFieldsByOrder,
} from '../../../domain/services/customFieldValues';
import { useCustomFieldListing } from '../../hooks/useCustomFieldListing';
import { useRecordIdentityText } from '../../shared/entityScreen/useRecordIdentityText';
import { useRecordFormValidation } from '../../shared/entityScreen/useRecordFormValidation';
import { useEntityDetail } from '../../shared/entityScreen/useEntityDetail';
import type { ScreenActions } from '../../shared/entityScreen/useScreenActions';
import { useRecordDocumentsPort, useRecordNotesPort } from '../../shared/entityScreen/useRecordPorts';
import { useRecordFileUpload } from '../../shared/entityScreen/useRecordFilePort';
import type {
  EntityDocumentsController,
  EntityNotesController,
  FieldFileUpload,
} from '../../shared/entityScreen/types';
import type { TagStoreAdapter } from '../../components/ui/TagManager';
import type { EntityDetailExtraTab, EntityDetailTab } from '../../components/layout/EntityDetailView';
import { useTagAdapter } from '../../shared/entityScreen/useTagAdapter';
import type { EditWindowState } from '../../shared/entityScreen/useEditWindow';
import type { RecordLockState } from '../../shared/entityScreen/useRecordLock';
import { hiddenParentFieldKey, isBoundScreen, isOwnedByParentScreen, screenDataCollection } from '../../../domain/services/screenDataCollection';
import { parentLinkValue } from '../../../domain/services/parentLock';
import { autoValueFields, generateAutoValue } from '../../../domain/services/autoValue';
import { screenForDisplay, useEntityFormFields, useResolvedFields } from '../../shared/useEntityFormFields';
import { useLabel, useT } from '../../shared/i18n/useT';
import { useNewRecordTitle } from '../../shared/entityScreen/useNewRecordTitle';
import type {
  CustomFieldValue,
  EntityRecord,
  FieldDefinition,
  ScreenDefinition,
} from '../../../domain/entities';

export type ViewDynamicRecordTab = 'data' | 'notes' | 'documents';

export interface ViewDynamicRecordViewModel {
  definition: ScreenDefinition | null;
  isAvailable: boolean;
  isLoadingDefinition: boolean;
  isNew: boolean;
  /** Algum campo foi alterado e ainda não foi salvo — exposto às expressões como `isDirty`. */
  isDirty: boolean;
  screenActions: ScreenActions;
  /** A COLEÇÃO do registro — o que `<entity>` vira nas expressões dos campos. */
  collection: string;
  canSave: boolean;
  canDeleteRecordParts: boolean;
  canManageDocumentTypes: boolean;
  /** `<coleção>.update` ou `.attach` (#35). */
  canAttachDocuments: boolean;
  /** `<coleção>.update` ou `.annotate` (#36). */
  canAddNotes: boolean;
  /** `<coleção>.update` ou `.tag` (#37), com a janela de edição aberta. */
  canApplyTags: boolean;
  /** Excluir é de admin — ou do autor, quando a tela declara `authorCanDelete`. */
  canDelete: boolean;
  /** A janela de edição do registro. `null` = a tela não declara prazo, ou o registro é novo. */
  editWindow: EditWindowState | null;
  /** A trava por estado do registro (#124). `null` = a tela não declara trava, ou o registro é novo. */
  recordLock: RecordLockState | null;
  /** O cabeçalho oferece Clonar: pede `create`, e some onde a trava não deixa a cópia nascer (`clone: false`, pai travado). */
  canClone: boolean;
  /**
   * O registro aberto pertence a outro container que não o de trabalho (#74): o aviso e a troca. As
   * referências seguem o container de trabalho, e a integridade de mesma raiz recusa misturar.
   */
  otherContainer: { message: string; switchLabel: string; onSwitch: () => void } | null;
  /** O prazo passou, ou o registro está travado: os campos travam e salvar some, com o motivo à vista. */
  isEditLocked: boolean;
  screenKey: string;
  recordId: string | null;
  /** O registro como está gravado — o que a leitura do celular mostra. `null` enquanto carrega, e num registro novo. */
  record: EntityRecord | null;
  activeTab: EntityDetailTab;
  setActiveTab: (tab: EntityDetailTab) => void;
  sortedFields: FieldDefinition[];
  formValues: Record<string, CustomFieldValue>;
  setFieldValue: (fieldKey: string, value: CustomFieldValue) => void;
  mergeValues: (patch: Record<string, unknown>) => void;
  fieldErrors: Record<string, string>;
  isSaving: boolean;
  handleSave: () => Promise<void>;
  handleClone: () => void;
  copyLinkDone: boolean;
  handleCopyDeepLink: () => void;
  recordToDelete: EntityRecord | null;
  /** O registro a excluir nomeado como o cartão o mostra — é o que o modal de confirmação cita. */
  deleteTitle: string;
  requestDelete: () => void;
  cancelDelete: () => void;
  confirmDelete: () => Promise<void>;
  isDeleting: boolean;
  recordNotFound: boolean;
  /** Relê o registro — para a leitura do celular, que não acompanha a coleção. */
  reread: () => Promise<void>;
  /** Título do REGISTRO (campo-título). Vazio → o cabeçalho cai no nome da tela. */
  recordTitle: string;
  /** Subtítulo do registro (`subtitleFieldKey`), abaixo do título. Vazio → sem subtítulo. */
  recordSubtitle: string;
  /** Imagem do registro (`imageFieldKey`), no lugar do ícone da tela. Ausente = o ícone. */
  recordImageUrl: string | null;
  /** Envio dos campos `file`. Ausente = campos de arquivo somente-leitura. */
  fileUpload: FieldFileUpload | null;
  notesController: EntityNotesController;
  docsController: EntityDocumentsController;
  childTabs: EntityDetailExtraTab[];
  tagAdapter: TagStoreAdapter;
  isTagManagerOpen: boolean;
  openTagManager: () => void;
  closeTagManager: () => void;
}

type Values = Record<string, CustomFieldValue>;

const NO_DEMAND: readonly string[] = [];

/**
 * `readOnly` é a leitura do celular: ela não gera código nem confere unicidade, e por isso não precisa da
 * coleção na memória — abrir UM registro por um aviso lia até 500. O registro vem por id, a menos que já
 * esteja entre os carregados.
 *
 * `phoneCreate` é o registro novo no celular (#165). Ele só pede a coleção quando a tela gera código, que é
 * o único que a confere no aparelho — a chave única é recusada pela gravação de qualquer jeito. E o filho
 * criado volta ao pai FECHANDO o formulário: o pai já está embaixo, e a chave que o computador monta para
 * voltar nem sempre é a mesma com que o celular o abriu.
 */
export const useViewDynamicRecordViewModel = (
  tabKey: string,
  { readOnly = false, phoneCreate = false }: { readOnly?: boolean; phoneCreate?: boolean } = {},
): ViewDynamicRecordViewModel => {
  const t = useT('core.records');
  const label = useLabel();
  const newRecordTitle = useNewRecordTitle();
  const { getDefinition, isLoading: isLoadingDefinition } = useScreenDefinitions();
  const { recordsByCollection, createRecord, newRecordId, updateRecord, deleteRecord } = useRecords();
  const { currentTenant } = useTenant();
  const { can } = useAuthorization();
  const { user, effectiveName } = useAuth();
  const { recordRepository } = useDI();

  const screenKey = useMemo(() => parseDynamicTabKey(tabKey)?.screenKey ?? '', [tabKey]);
  const recordId = useMemo(() => {
    const t = parseDynamicTabKey(tabKey);
    return t?.kind === 'view' ? (t.recordId ?? null) : null;
  }, [tabKey]);
  const stored = useMemo(() => getDefinition(screenKey) ?? null, [getDefinition, screenKey]);
  const definition = useMemo(() => screenForDisplay(stored, label), [stored, label]);

  // Ao criar um filho a partir da aba do pai, a chave carrega quem é o pai.
  const parentContext = useMemo(() => {
    const info = parseDynamicTabKey(tabKey);
    return info?.parentEntity && info.parentId
      ? { entity: info.parentEntity, id: info.parentId, fieldKey: info.parentFieldKey ?? null }
      : null;
  }, [tabKey]);
  // O filho que segue o pai (`fromParent`) lê o pai GRAVADO; na criação, o pai da aba de onde veio.
  const newRecordParentLink = useMemo<Record<string, unknown> | null>(() => {
    const fieldKey = definition?.parentFieldKey;
    return parentContext && fieldKey && parentContext.entity === definition?.parentEntity
      ? { [fieldKey]: parentContext.id }
      : null;
  }, [definition?.parentFieldKey, definition?.parentEntity, parentContext]);
  const isAvailable = !!definition && definition.origin !== 'builtin';
  const canManageDocumentTypes = can(PERMISSION_DOCUMENT_TYPES_MANAGE);

  // Tela que é VISÃO sobre outra coleção lê e grava lá, e herda os campos da entidade alvo.
  const collection = definition ? screenDataCollection(definition) : screenKey;
  const canDeleteRecords = can(`${collection}.delete`);
  // Anexar e anotar completam o registro sem alterá-lo: quem altera faz os dois, e quem só tem
  // `.attach`/`.annotate` também — a mesma alternativa das regras.
  const canUpdateRecords = can(`${collection}.update`);
  const canAttachDocuments = canUpdateRecords || can(attachPermissionId(collection));
  const canAddNotes = canUpdateRecords || can(annotatePermissionId(collection));
  const isBound = !!definition && isBoundScreen(definition);
  const boundFields = useEntityFormFields(isBound ? collection : '');

  // Os rótulos passam por `useResolvedFields` NOS DOIS ramos. A tela que declara os próprios campos
  // — toda extensão — chegava aqui crua, e o formulário mostrava a referência em vez do texto.
  const declaredFields = useMemo(
    () => (isBound ? boundFields.fields : definition ? sortFieldsByOrder(definition.fields) : []),
    [isBound, boundFields.fields, definition],
  );
  const sortedFields = useResolvedFields(declaredFields);

  // O registro é procurado entre os carregados (o fora da janela vem por id), e o código gerado
  // (`autoValue`) confere a unicidade contra eles: a tela aberta pede a coleção.
  const generatesCode = useMemo(() => autoValueFields(sortedFields).length > 0, [sortedFields]);
  const demandsCollection = !readOnly && (!phoneCreate || generatesCode);
  const collectionDemand = useMemo(() => (collection && demandsCollection ? [collection] : NO_DEMAND), [collection, demandsCollection]);
  useRecordDemand(collectionDemand);
  const titleFieldKey = definition?.titleFieldKey ?? '';

  const listing = useCustomFieldListing(sortedFields);
  const identity = useRecordIdentityText(definition, sortedFields, listing.displayValue);

  const getByIdUC = useMemo(() => makeGetRecordByIdUseCase(recordRepository), [recordRepository]);

  const parse = useCallback((tk: string) => {
    const t = parseDynamicTabKey(tk);
    return {
      isNew: t?.kind === 'new',
      recordId: t?.kind === 'view' ? (t.recordId ?? null) : null,
      cloneSourceId: t?.cloneSourceId ?? null,
    };
  }, []);

  const findInStore = useCallback(
    (id: string) => (recordsByCollection[collection] ?? []).find((r) => r.id === id) ?? null,
    [recordsByCollection, collection],
  );

  const getById = useCallback(
    (id: string) => (currentTenant ? getByIdUC.execute(currentTenant.id, collection, id) : Promise.resolve(null)),
    [getByIdUC, currentTenant, collection],
  );

  // O container de trabalho (#74): a tela que aponta DIRETO a tela de container recebe, no registro novo,
  // a referência preenchida e oculta. Na cadeia (o lançamento do lote), a referência é o lote — o
  // seletor dele já vem estreitado pelo container.
  const { collection: containerCollection, selectedId: workingContainer, select: selectContainer } = useWorkingContainer();
  const visibility = readMemberVisibility(getDefinition(collection)?.memberVisibility);
  const visibilityRoot = visibilityRootOf(visibility);
  const containerField = directContainerField(visibility, containerCollection);
  // A chave da aba diz se o registro é novo antes de o detalhe existir — e o detalhe depende destes valores.
  const isNewTab = parseDynamicTabKey(tabKey)?.kind === 'new';
  const prefilledContainerField: string | null = isNewTab && workingContainer && containerField ? containerField : null;

  const recordToValues = useCallback(
    (record: EntityRecord | null) => {
      const values = buildInitialFormValues(sortedFields, record);
      if (!record && prefilledContainerField && workingContainer) values[prefilledContainerField] = workingContainer;
      // Registro filho novo já nasce vinculado ao pai que abriu a aba — pelo campo que a chave
      // carrega, ou pelo `parentFieldKey` da tela. Num `multi`, como lista: uma string ali era
      // descartada ao gravar, e o registro nascia solto.
      const linkFieldKey = parentContext?.fieldKey ?? definition?.parentFieldKey;
      if (parentContext && linkFieldKey) {
        const linkField = sortedFields.find((field) => field.key === linkFieldKey);
        values[linkFieldKey] = parentLinkValue(linkField, parentContext.id);
      }
      return values;
    },
    [sortedFields, parentContext, definition, prefilledContainerField, workingContainer],
  );

  // Rótulo da aba: o campo-TÍTULO do registro — é por ele que o usuário reconhece o que está aberto,
  // e é o mesmo nome que aparece na listagem, na busca e numa menção. O subtítulo só entra quando o
  // título está vazio, para a aba não ficar "Sem título".
  const resolveTabTitle = useCallback(
    (record: EntityRecord | null, isNew: boolean) => {
      if (!definition) return null;
      if (isNew) return newRecordTitle(definition);
      if (!record) return null;
      return label(identity.titleOf(record) || identity.subtitleOf(record)
        || resolveRecordTitle(record, titleFieldKey));
    },
    [definition, identity, titleFieldKey, newRecordTitle, label],
  );

  const resolveTitleFromValues = useCallback(
    (values: Values) => resolveRecordTitle(formValuesToStoredValues(sortedFields, values), titleFieldKey),
    [sortedFields, titleFieldKey],
  );

  const validate = useRecordFormValidation(collection, sortedFields);

  const create = useCallback(
    async (values: Values, recordId: string | null) => {
      const stored = formValuesToStoredValues(sortedFields, values);
      const created = await createRecord(collection, stored, recordId ?? undefined);
      return { id: created.id, title: resolveRecordTitle(created, titleFieldKey) };
    },
    [sortedFields, titleFieldKey, createRecord, collection],
  );

  const newId = useCallback(() => newRecordId(collection), [newRecordId, collection]);

  const update = useCallback(
    async (id: string, values: Values) => {
      await updateRecord(collection, id, {
        ...formValuesToStoredValues(sortedFields, values),
        updatedBy: user?.id ?? '',
        updatedByName: effectiveName,
        updatedByPhotoURL: user?.photoURL ?? '',
      });
    },
    [sortedFields, updateRecord, collection, user, effectiveName],
  );

  const deepLinkKey = useCallback(
    (id: string) => recordTabKeyOf(definition, screenKey, id),
    [definition, screenKey],
  );
  const cloneKey = useCallback((id: string) => buildCloneTabKey(screenKey, id), [screenKey]);
  const remove = useCallback((id: string) => deleteRecord(collection, id), [deleteRecord, collection]);

  // Registro filho volta para o pai ao salvar. Na criação o pai vem da chave da aba; na edição,
  // do valor já gravado no campo de vínculo. Vale só para o registro que PERTENCE ao pai — o
  // relacionado é uma tela de topo, e sair dela ao salvar seria perder o lugar.
  const returnTabKey = useMemo(() => {
    if (!definition || !isOwnedByParentScreen(definition)) return undefined;
    if (parentContext) return buildEntityViewTabKey(parentContext.entity, parentContext.id);
    if (!definition.parentEntity || !definition.parentFieldKey || !recordId) return undefined;
    const existing = (recordsByCollection[collection] ?? []).find((r) => r.id === recordId);
    const parentId = existing?.[definition.parentFieldKey];
    return typeof parentId === 'string' && parentId
      ? buildEntityViewTabKey(definition.parentEntity, parentId)
      : undefined;
  }, [parentContext, definition, recordId, recordsByCollection, collection]);

  // O campo de vínculo não é DESENHADO no formulário aberto de dentro do pai (já vem preenchido).
  // Aberto pela tela própria do filho, o pai não é conhecido, e o campo aparece como declarado — ver
  // `hiddenParentFieldKey`. Ele fica no formulário sem ser desenhado, e não fora dele: tirado da
  // lista, deixava de ser origem do `optionsFilter` de outro campo, e o seletor "itens do mesmo
  // pedido" passava a oferecer a coleção inteira (#65).
  const hiddenFieldKey = definition ? hiddenParentFieldKey(definition, parentContext) : null;
  const formFields = useMemo(
    () => sortedFields.map((f) =>
      f.key === hiddenFieldKey || f.key === prefilledContainerField ? hideFieldInForm(f) : f),
    [sortedFields, hiddenFieldKey, prefilledContainerField],
  );

  const notesPort = useRecordNotesPort(collection);
  const documentsPort = useRecordDocumentsPort(collection);

  const messages = useMemo(() => {
    const entity = definition ? label(definition.titleSingular) : t('record.title');
    return {
      created: t('record.created', { entity }),
      updated: t('record.updated', { entity }),
      error: t('record.save-failed'),
    };
  }, [definition, t, label]);

  const detail = useEntityDetail<EntityRecord>({
    tabKey,
    entityKey: collection,
    configScreenKey: screenKey,
    parse,
    findInStore,
    getById,
    recordToValues,
    resolveTabTitle,
    resolveTitleFromValues,
    validate,
    create,
    update,
    messages,
    deepLinkKey,
    cloneKey,
    remove,
    removedMessage: t('record.deleted'),
    removeErrorMessage: t('record.delete-failed'),
    notesPort,
    documentsPort,
    hasNotes: !!definition?.hasNotes,
    hasDocuments: !!definition?.hasDocuments,
    // No celular a ação que grava deixa a pessoa no registro: quem a leva ao pai é o voltar.
    returnTabKey: readOnly || (phoneCreate && parentContext) ? undefined : returnTabKey,
    ...(phoneCreate && parentContext ? { afterCreate: 'close' as const } : {}),
    readOnly,
    newId,
    lockScreen: definition,
    newRecordParentLink,
  });

  const fileUpload = useRecordFileUpload(collection, detail.ensureRecordId);

  const sourceRecord = detail.record;
  const { setFieldValue } = detail;

  /**
   * Os códigos gerados (`autoValue`) de um registro NOVO. Fica em efeito porque sortear é impuro, e
   * só semeia o campo vazio: o valor sugerido continua editável, e um clone que já trouxe código
   * preenchido não é sobrescrito. A unicidade é conferida contra os registros já carregados da
   * coleção — a mesma garantia que a tela fixa dava.
   */
  const pendingAutoValues = useMemo(
    () => (detail.isNew
      ? autoValueFields(sortedFields).filter((field) => !readRecordText(detail.values, field.key))
      : []),
    [detail.isNew, detail.values, sortedFields],
  );
  const collectionRecords = recordsByCollection[collection];

  useEffect(() => {
    for (const field of pendingAutoValues) {
      const taken = new Set((collectionRecords ?? []).map((record) => readRecordText(record, field.key)));
      setFieldValue(field.key, generateAutoValue(field.pattern, taken));
    }
  }, [pendingAutoValues, collectionRecords, setFieldValue]);

  // Cabeçalho: título e subtítulo do REGISTRO, como nas telas fixas.
  const recordTitle = sourceRecord ? identity.titleOf(sourceRecord) : '';
  // Pela regra do cartão, e não `record.title`, que é só um campo que se chama assim (#133).
  const deleteTitle = detail.record
    ? label(identity.titleOf(detail.record) || resolveRecordTitle(detail.record, titleFieldKey))
    : '';
  const recordSubtitle = sourceRecord ? identity.subtitleOf(sourceRecord) : '';
  const recordImageUrl = resolveRecordImageUrl(sourceRecord, sortedFields, definition?.imageFieldKey);

  const tagIdsOf = useCallback(() => sourceRecord?.tagIds ?? [], [sourceRecord]);
  const { refetch } = detail;
  const setRecordTags = useCallback(async (entityId: string, tagIds: string[]) => {
    await updateRecord(collection, entityId, { tagIds });
    // A leitura do celular não assina a coleção, e sem reler mostraria as etiquetas de antes.
    if (readOnly) await refetch();
  }, [updateRecord, collection, readOnly, refetch]);
  const tagAdapter = useTagAdapter(collection, tagIdsOf, setRecordTags, definition?.tagCollection);

  // Excluir exige a permissão de exclusão DESTA coleção, salvo onde a tela declara que a autoria é a
  // posse. Espelha o `firestore.rules`.
  // Gravar um registro NOVO é criar; gravar um que já existe é alterar. São permissões diferentes, e
  // a mesma tela serve às duas — é por isso que a conta é feita aqui, e não uma vez só.
  //
  // A janela de edição soma às permissões, nunca as substitui: depois do prazo, nem quem tem
  // `update` grava — e a regra do Firestore recusaria do mesmo jeito.
  // A trava por estado (#124) e a do pai somam do mesmo jeito; a conta é uma só (`detail.lock`), a mesma
  // que as expressões das ações do cabeçalho leem como `lock` (#130).
  const { editWindow, recordLock, status: lockStatus } = detail.lock;
  const isWindowClosed = editWindow !== null && !editWindow.isOpen;
  const isEditLocked = lockStatus.locked;

  const recordRoot = (sourceRecord as Record<string, unknown> | null | undefined)?.[VISIBILITY_ROOT_FIELD];
  const otherContainer = useMemo(() => {
    if (detail.isNew || !workingContainer || !containerCollection || visibilityRoot?.collection !== containerCollection) return null;
    if (typeof recordRoot !== 'string' || recordRoot === workingContainer) return null;
    const containerScreen = getDefinition(containerCollection);
    const rootRecord = (recordsByCollection[containerCollection] ?? []).find((record) => record.id === recordRoot);
    const rootTitle = String((rootRecord as Record<string, unknown> | undefined)?.[containerScreen?.titleFieldKey ?? ''] ?? recordRoot);
    return {
      message: t('working-container.record.other', { root: rootTitle }),
      switchLabel: t('working-container.record.switch', { root: rootTitle }),
      onSwitch: () => selectContainer(recordRoot),
    };
  }, [detail.isNew, workingContainer, containerCollection, visibilityRoot, recordRoot, getDefinition, recordsByCollection, t, selectContainer]);
  const canSave = can(`${collection}.${detail.isNew ? 'create' : 'update'}`) && !isEditLocked;
  // Etiquetar é gravar `tagIds` no registro: a janela fechada o recusa como recusa qualquer alteração.
  const canApplyTags = (canUpdateRecords || can(tagPermissionId(collection))) && !isWindowClosed;

  const canDelete = (canDeleteRecords
    || (!!definition?.authorCanDelete && !!sourceRecord && sourceRecord.createdBy === user?.id))
    && lockStatus.canDelete;

  return {
    definition,
    isAvailable,
    isLoadingDefinition,
    isNew: detail.isNew,
    isDirty: detail.isDirty,
    screenActions: detail.screenActions,
    collection,
    canSave,
    canDeleteRecordParts: canDeleteRecords,
    canManageDocumentTypes,
    canAttachDocuments,
    canAddNotes,
    canApplyTags,
    canDelete,
    editWindow,
    recordLock,
    // Duplicar é criar: pede `create`, como o gesto do cartão.
    canClone: lockStatus.canClone && can(`${collection}.create`),
    otherContainer,
    isEditLocked,
    screenKey,
    recordId,
    record: detail.record,
    activeTab: detail.activeTab,
    setActiveTab: detail.setActiveTab,
    sortedFields: formFields,
    formValues: detail.values,
    setFieldValue: detail.setFieldValue,
    mergeValues: detail.mergeValues,
    fieldErrors: detail.fieldErrors,
    isSaving: detail.isSaving,
    handleSave: detail.handleSave,
    handleClone: detail.handleClone,
    copyLinkDone: detail.copyLinkDone,
    handleCopyDeepLink: detail.handleCopyDeepLink,
    recordToDelete: detail.isDeleteOpen ? detail.record : null,
    deleteTitle,
    requestDelete: detail.requestDelete,
    cancelDelete: detail.cancelDelete,
    confirmDelete: detail.confirmDelete,
    isDeleting: detail.isDeleting,
    recordNotFound: detail.recordNotFound,
    reread: refetch,
    recordTitle,
    recordSubtitle,
    recordImageUrl,
    fileUpload,
    notesController: detail.notesController,
    docsController: detail.docsController,
    childTabs: detail.childTabs,
    tagAdapter,
    isTagManagerOpen: detail.isTagManagerOpen,
    openTagManager: detail.openTagManager,
    closeTagManager: detail.closeTagManager,
  };
};
