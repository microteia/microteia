import { useCallback, useMemo } from 'react';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useRecords } from '../../../stores/useRecords';
import { useRecordDemand } from '../../../stores/useRecordDemand';
import { useTenant } from '../../../stores/useTenant';
import { useAuthorization } from '../../../stores/useAuthorization';
import { PERMISSION_DOCUMENT_TYPES_MANAGE, annotatePermissionId, attachPermissionId, tagPermissionId } from '../../../domain/schema/access';
import { useAuth } from '../../../stores/useAuth';
import { useDI } from '../../../infrastructure/di/useDI';
import { makeGetRecordByIdUseCase } from '../../../domain/usecases/records/GetRecordByIdUseCase';
import {
  buildInitialFormValues,
  formValuesToStoredValues,
  resolveRecordImageUrl,
  resolveRecordTitle,
  sortFieldsByOrder,
} from '../../../domain/services/customFieldValues';
import { useCustomFieldListing } from '../../hooks/useCustomFieldListing';
import { useRecordIdentityText } from '../entityScreen/useRecordIdentityText';
import { useRecordFormValidation } from '../entityScreen/useRecordFormValidation';
import { useEntityDetail } from '../entityScreen/useEntityDetail';
import { useRecordFileUpload } from '../entityScreen/useRecordFilePort';
import { useRecordDocumentsPort, useRecordNotesPort } from '../entityScreen/useRecordPorts';
import type { RecordDetailViewModel } from '../../components/layout/RecordDetailSurface';
import type { CustomFieldValue, EntityRecord } from '../../../domain/entities';
import { useTagAdapter } from '../entityScreen/useTagAdapter';
import { useEditWindow } from '../entityScreen/useEditWindow';
import { useRecordLock } from '../entityScreen/useRecordLock';
import { useParentRecordLock } from '../entityScreen/useParentRecordLock';
import { isBoundScreen, screenDataCollection } from '../../../domain/services/screenDataCollection';
import { screenForDisplay, useEntityFormFields, useResolvedFields } from '../useEntityFormFields';

import { useLabel, useT } from '../i18n/useT';
import { useNewRecordTitle } from '../entityScreen/useNewRecordTitle';

type Values = Record<string, CustomFieldValue>;

export interface EntityDetailVMOptions {
  /** Prefixo das abas da própria tela de edição da extensão (ex.: 'processo-clone-edit:'). */
  editKeyPrefix: string;
}

/**
 * View model de DETALHE (criar/editar) de uma entidade dinâmica, para uma tela de código de extensão.
 * Espelha o detalhe nativo (`useViewDynamicRecordViewModel`) — mesma superfície, ações, abas e regras —
 * mas resolve a tela pelo `sourceId` e aponta os links (copiar link, clonar, reabrir ao salvar) para a
 * PRÓPRIA tela de edição da extensão (`editKeyPrefix`), não para o detalhe nativo. Combinado com
 * `RecordDetailSurface`, dá ao editor da extensão a mesma fidelidade do sistema com uma linha.
 */
export const useEntityDetailVM = (
  sourceId: string,
  tabKey: string,
  { editKeyPrefix }: EntityDetailVMOptions,
): RecordDetailViewModel => {
  const t = useT('core.records');
  const label = useLabel();
  const newRecordTitle = useNewRecordTitle();
  const { dynamicScreens, isLoading: isLoadingDefinition } = useScreenDefinitions();
  const { recordsByCollection, createRecord, newRecordId, updateRecord, deleteRecord } = useRecords();
  const { currentTenant } = useTenant();
  const { can } = useAuthorization();
  const { user, effectiveName } = useAuth();
  const { recordRepository } = useDI();

  const stored = useMemo(
    () => dynamicScreens.find((d) => (d.sourceId ?? d.id) === sourceId) ?? null,
    [dynamicScreens, sourceId],
  );
  const definition = useMemo(() => screenForDisplay(stored, label), [stored, label]);
  const screenKey = definition?.id ?? '';
  const isAvailable = !!definition && definition.origin !== 'builtin';
  const canManageDocumentTypes = can(PERMISSION_DOCUMENT_TYPES_MANAGE);

  // Numa tela BOUND os registros (e as regras de gravação) são os da coleção alvo — ver
  // `screenDataCollection`. A chave da tela segue endereçando só as abas desta extensão.
  const collection = definition ? screenDataCollection(definition) : screenKey;
  // O registro aberto é procurado entre os carregados da coleção, que este detalhe pede.
  const collectionDemand = useMemo(() => (collection ? [collection] : []), [collection]);
  useRecordDemand(collectionDemand);
  const canDeleteRecords = can(`${collection}.delete`);
  const canUpdateRecords = can(`${collection}.update`);
  const canAttachDocuments = canUpdateRecords || can(attachPermissionId(collection));
  const canAddNotes = canUpdateRecords || can(annotatePermissionId(collection));
  const isBound = !!definition && isBoundScreen(definition);
  const boundFields = useEntityFormFields(isBound ? collection : '');

  // Rótulo declarativo resolve NOS DOIS ramos — ver `useResolvedFields`.
  const declaredFields = useMemo(
    () => (isBound ? boundFields.fields : definition ? sortFieldsByOrder(definition.fields) : []),
    [isBound, boundFields.fields, definition],
  );
  const sortedFields = useResolvedFields(declaredFields);
  const titleFieldKey = definition?.titleFieldKey ?? '';

  const listing = useCustomFieldListing(sortedFields);
  const identity = useRecordIdentityText(definition, sortedFields, listing.displayValue);

  const parseTab = useCallback((tk: string) => {
    const rest = tk.startsWith(editKeyPrefix) ? tk.slice(editKeyPrefix.length) : '';
    if (rest === '' || rest === 'new') return { isNew: true, recordId: null, cloneSourceId: null };
    if (rest.startsWith('clone:')) return { isNew: true, recordId: null, cloneSourceId: rest.slice('clone:'.length) };
    return { isNew: false, recordId: rest, cloneSourceId: null };
  }, [editKeyPrefix]);

  const recordId = useMemo(() => parseTab(tabKey).recordId, [parseTab, tabKey]);

  const getByIdUC = useMemo(() => makeGetRecordByIdUseCase(recordRepository), [recordRepository]);

  const findInStore = useCallback(
    (id: string) => (recordsByCollection[collection] ?? []).find((r) => r.id === id) ?? null,
    [recordsByCollection, collection],
  );
  const getById = useCallback(
    (id: string) => (currentTenant ? getByIdUC.execute(currentTenant.id, collection, id) : Promise.resolve(null)),
    [getByIdUC, currentTenant, collection],
  );

  const recordToValues = useCallback(
    (record: EntityRecord | null) => buildInitialFormValues(sortedFields, record),
    [sortedFields],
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

  const deepLinkKey = useCallback((id: string) => `${editKeyPrefix}${id}`, [editKeyPrefix]);
  const cloneKey = useCallback((id: string) => `${editKeyPrefix}clone:${id}`, [editKeyPrefix]);
  const remove = useCallback((id: string) => deleteRecord(collection, id), [deleteRecord, collection]);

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
    parse: parseTab,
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
    newId,
  });

  const fileUpload = useRecordFileUpload(collection, detail.ensureRecordId);

    const sourceRecord = detail.record;

  // Cabeçalho: título e subtítulo do REGISTRO, como nas telas fixas.
  const recordTitle = sourceRecord ? identity.titleOf(sourceRecord) : '';
  const recordSubtitle = sourceRecord ? identity.subtitleOf(sourceRecord) : '';
  const recordImageUrl = resolveRecordImageUrl(sourceRecord, sortedFields, definition?.imageFieldKey);

  const tagIdsOf = useCallback(() => sourceRecord?.tagIds ?? [], [sourceRecord]);
  const setRecordTags = useCallback(
    (entityId: string, tagIds: string[]) => updateRecord(collection, entityId, { tagIds }),
    [updateRecord, collection],
  );
  const tagAdapter = useTagAdapter(collection, tagIdsOf, setRecordTags, definition?.tagCollection);

  // Excluir exige a permissão de exclusão DESTA coleção, salvo onde a tela declara que a autoria é a
  // posse. Espelha o `firestore.rules`.
  // Gravar um registro NOVO é criar; gravar um que já existe é alterar. São permissões diferentes, e
  // a mesma tela serve às duas — é por isso que a conta é feita aqui, e não uma vez só.
  //
  // A janela de edição soma às permissões, nunca as substitui: depois do prazo, nem quem tem
  // `update` grava — e a regra do Firestore recusaria do mesmo jeito.
  const editWindow = useEditWindow(definition?.editWindow, sourceRecord?.createdAt, detail.isNew);
  // A trava por estado (#124) soma do mesmo jeito: no estado travado, nenhum cliente grava — a saída é
  // a automação que a tela declara, pelo servidor. Etiquetar continua: é classificar, não alterar.
  const stateLock = useRecordLock(definition?.lock, sourceRecord as Record<string, unknown> | null | undefined, detail.isNew);
  // O filho que segue o pai (`fromParent`): aqui não há aba do pai, e a criação só é conferida ao gravar.
  const parentLock = useParentRecordLock(definition, detail.isNew ? null : sourceRecord as Record<string, unknown> | null | undefined);
  const recordLock = stateLock ?? parentLock;
  const isWindowClosed = editWindow !== null && !editWindow.isOpen;
  const isEditLocked = isWindowClosed || (recordLock?.isLocked ?? false);
  const canSave = can(`${collection}.${detail.isNew ? 'create' : 'update'}`) && !isEditLocked;
  // Etiquetar é gravar `tagIds` no registro: a janela fechada o recusa como recusa qualquer alteração.
  const canApplyTags = (canUpdateRecords || can(tagPermissionId(collection))) && !isWindowClosed;

  const canDelete = (canDeleteRecords
    || (!!definition?.authorCanDelete && !!sourceRecord && sourceRecord.createdBy === user?.id))
    && (editWindow?.canDelete ?? true)
    && (recordLock?.canDelete ?? true);

  return {
    definition,
    isAvailable,
    isLoadingDefinition,
    isNew: detail.isNew,
    isDirty: detail.isDirty,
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
    canClone: recordLock?.canClone ?? true,
    isEditLocked,
    screenKey,
    recordId,
    recordNotFound: detail.recordNotFound,
    recordTitle,
    recordSubtitle,
    recordImageUrl,
    fileUpload,
    sortedFields,
    formValues: detail.values,
    setFieldValue: detail.setFieldValue,
    mergeValues: detail.mergeValues,
    fieldErrors: detail.fieldErrors,
    isSaving: detail.isSaving,
    handleSave: detail.handleSave,
    handleClone: detail.handleClone,
    copyLinkDone: detail.copyLinkDone,
    handleCopyDeepLink: detail.handleCopyDeepLink,
    screenActions: detail.screenActions,
    activeTab: detail.activeTab,
    setActiveTab: detail.setActiveTab,
    childTabs: detail.childTabs,
    notesController: detail.notesController,
    docsController: detail.docsController,
    tagAdapter,
    isTagManagerOpen: detail.isTagManagerOpen,
    openTagManager: detail.openTagManager,
    closeTagManager: detail.closeTagManager,
    recordToDelete: detail.isDeleteOpen ? detail.record : null,
    requestDelete: detail.requestDelete,
    cancelDelete: detail.cancelDelete,
    confirmDelete: detail.confirmDelete,
    isDeleting: detail.isDeleting,
  };
};
