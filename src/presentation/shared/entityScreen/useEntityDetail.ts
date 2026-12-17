import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../../../stores/useWorkspace';
import { useNotification } from '../../../stores/useNotification';
import { useTenant } from '../../../stores/useTenant';
import { useRecordDialog } from '../../../stores/useRecordDialog';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useAuthorization } from '../../../stores/useAuthorization';
import { collectionPermissionId } from '../../../domain/schema/access/permission';
import { useRecords } from '../../../stores/useRecords';
import { useActions } from '../../../stores/useActions';
import { mobileRecordActions } from '../../../domain/schema/ui/mobileActions';
import { useRecordActions } from '../recordActions/useRecordActions';
import { applyResult, outcomeNeedsForm, useScreenActions } from './useScreenActions';
import type { ScreenActions } from './useScreenActions';
import { useRecordLockState } from './useRecordLockState';
import type { RecordLockStates } from './useRecordLockState';
import type { RecordLockScreen } from '../../../domain/schema/recordLock';
import { setValueByPath } from '../../../domain/services/customFieldValues';
import type { ActionOutcome, CustomFieldValue, EntityRecord } from '../../../domain/entities';
import type { EntityDetailExtraTab, EntityDetailTab } from '../../components/layout/EntityDetailView';
import { useRecordSurfaceTabs } from './useRecordSurfaceTabs';
import { useEntityDetailChrome } from './useEntityDetailChrome';
import { useEntityNotes } from './useEntityNotes';
import { useEntityDocuments } from './useEntityDocuments';
import { useLabel, useT } from '../i18n/useT';
import { LocalizedError } from '../../../domain/errors/LocalizedError';
import { storeEvents, StoreEvents } from '../../../infrastructure/events/StoreEventEmitter';
import { RecordRulesError } from '../../../data/utils/recordRulesGate';

import type {
  DocumentsPort,
  EntityDocumentsController,
  EntityNotesController,
  NotesPort,
} from './types';

type Values = Record<string, CustomFieldValue>;

export interface EntityValidationResult {
  message: string;
  fieldErrors: Record<string, string>;
}

export interface EntityDetailConfig<TRecord extends { id: string }> {
  tabKey: string;
  /** Chave da entidade ('cases', 'contracts', … ou o id da tela dinâmica) — usada para achar as telas filhas. */
  entityKey: string;
  /**
   * Tela que CONFIGURA este detalhe (ações do cabeçalho). Só difere de `entityKey` numa tela que é
   * visão sobre a coleção de outra entidade: a configuração é da tela, os registros são da coleção.
   */
  configScreenKey?: string;
  parse: (tabKey: string) => { isNew: boolean; recordId: string | null; cloneSourceId: string | null };
  findInStore: (id: string) => TRecord | null;
  getById?: (id: string) => Promise<TRecord | null>;
  recordToValues: (record: TRecord | null, opts: { clone: boolean }) => Values;
  resolveTabTitle: (record: TRecord | null, isNew: boolean) => string | null;
  resolveTitleFromValues: (values: Values) => string;
  validate: (values: Values) => EntityValidationResult | null;
  /**
   * `recordId` vem preenchido quando um arquivo já foi enviado para o caminho desse id — o registro
   * tem de nascer NELE, e não num sorteado pelo Firestore. Ausente, a criação é a de sempre.
   */
  create: (values: Values, recordId: string | null) => Promise<{ id: string; title: string }>;
  update: (recordId: string, values: Values) => Promise<void>;
  messages: { created: string; updated: string; error: string };
  deepLinkKey: (id: string) => string;
  cloneKey: (id: string) => string;
  /** Ausente quando a tela não oferece exclusão no detalhe (ex.: Prazos). */
  remove?: (id: string) => Promise<void>;
  removedMessage?: string;
  removeErrorMessage?: string;
  /** 'reopen' (padrão) reabre a aba em modo edição; 'close' apenas fecha (ex.: Prazos). */
  afterCreate?: 'reopen' | 'close';
  /**
   * Quando presente, salvar (criar ou editar) fecha esta aba e volta para a informada — usado pelos
   * registros filhos, que voltam ao registro pai. `openTab` foca a aba se ela já estiver aberta.
   */
  returnTabKey?: string;
  notesPort: NotesPort;
  documentsPort: DocumentsPort;
  hasNotes: boolean;
  hasDocuments: boolean;
  /**
   * Cunha um id para um registro que ainda não existe. Ausente = a tela não precisa de id antes do
   * save, e `ensureRecordId` devolve `null`.
   */
  newId?: () => string;
  /**
   * O que a tela declara de trava (`lock`, `editWindow`, o pai). Ausente, o registro está sempre livre —
   * é o caso das telas que não declaram trava nenhuma.
   */
  lockScreen?: RecordLockScreen | null;
  /**
   * A leitura do celular: sem formulário na tela. As ações são as que a tela oferece lá, o que elas gravam
   * vale, e o que só preencheria campos é dito à pessoa em vez de ficar num formulário que ninguém vê.
   */
  readOnly?: boolean;
  /** Na criação a partir da aba do pai, o vínculo com ele (`{ <campo>: <id> }`): a trava do pai vale já ali. */
  newRecordParentLink?: Record<string, unknown> | null;
}

export interface EntityDetail<TRecord extends { id: string }> {
  isNew: boolean;
  /** Algum campo foi alterado e ainda não foi salvo — o `isDirty` das expressões e das Actions. */
  isDirty: boolean;
  record: TRecord | null;
  recordNotFound: boolean;
  values: Values;
  setFieldValue: (fieldKey: string, value: CustomFieldValue) => void;
  /** Mescla vários campos de uma vez — usado pelos efeitos de `onChange`. */
  mergeValues: (patch: Record<string, unknown>) => void;
  fieldErrors: Record<string, string>;
  isSaving: boolean;
  handleSave: () => Promise<void>;
  /**
   * O id deste registro, cunhando um se ele ainda não existe — é o que permite a um arquivo escolhido
   * antes do save já subir para o caminho definitivo. Só de handler: cunhar id é impuro.
   */
  ensureRecordId: () => string | null;
  activeTab: EntityDetailTab;
  setActiveTab: (tab: EntityDetailTab) => void;
  copyLinkDone: boolean;
  handleCopyDeepLink: () => void;
  handleClone: () => void;
  isTagManagerOpen: boolean;
  openTagManager: () => void;
  closeTagManager: () => void;
  requestDelete: () => void;
  cancelDelete: () => void;
  confirmDelete: () => Promise<void>;
  isDeleteOpen: boolean;
  isDeleting: boolean;
  notesController: EntityNotesController;
  docsController: EntityDocumentsController;
  /**
   * As abas além de Dados/Anotações/Documentos — as de telas-filhas e as que extensões contribuíram
   * em `record:<sourceId>`, numa lista só, na ordem que o escritório escolheu. A view repassa em
   * `extraTabs`.
   */
  childTabs: EntityDetailExtraTab[];
  /** Ações customizadas configuradas para o cabeçalho desta tela. */
  screenActions: ScreenActions;
  /** Relê o registro aberto — para quem o alterou por fora do formulário. */
  refetch: () => Promise<void>;
  /** As travas do registro — as mesmas que o escopo das ações do cabeçalho lê como `lock`. */
  lock: RecordLockStates;
}

export function useEntityDetail<TRecord extends { id: string }>(
  config: EntityDetailConfig<TRecord>,
): EntityDetail<TRecord> {
  const {
    tabKey, entityKey, configScreenKey, parse, findInStore, getById, recordToValues, resolveTabTitle, resolveTitleFromValues,
    validate, create, update, messages, deepLinkKey, cloneKey, remove, removedMessage,
    removeErrorMessage, notesPort, documentsPort, hasNotes, hasDocuments, newId,
    afterCreate = 'reopen', returnTabKey, lockScreen, newRecordParentLink, readOnly = false,
  } = config;

  const { setTabTitle, closeTab, openTab, activePanelId } = useWorkspace();
  const { notify } = useNotification();
  const t = useT('core.records');
  const label = useLabel();
  const { currentTenant } = useTenant();
  const { getDefinition } = useScreenDefinitions();
  const { updateRecord } = useRecords();
  const recordActions = useRecordActions();
  const { actions } = useActions();

  const { isNew, recordId, cloneSourceId } = useMemo(() => parse(tabKey), [parse, tabKey]);
  const isClone = cloneSourceId !== null;

  const storeRecord = useMemo(() => {
    const targetId = recordId ?? cloneSourceId;
    return targetId ? findInStore(targetId) : null;
  }, [recordId, cloneSourceId, findInStore]);

  const [fetchedRecord, setFetchedRecord] = useState<TRecord | null>(null);
  const [fetchAttempted, setFetchAttempted] = useState(false);

  useEffect(() => {
    const targetId = recordId ?? cloneSourceId;
    if (!targetId || storeRecord || !getById || !currentTenant) return;
    let cancelled = false;
    getById(targetId)
      .then((r) => { if (!cancelled) { setFetchedRecord(r); setFetchAttempted(true); } })
      .catch(() => { if (!cancelled) setFetchAttempted(true); });
    return () => { cancelled = true; };
  }, [recordId, cloneSourceId, storeRecord, getById, currentTenant]);

  const sourceRecord = storeRecord ?? fetchedRecord;
  const record = isNew ? null : sourceRecord;
  const recordNotFound = !isNew && !sourceRecord && fetchAttempted;
  const lock = useRecordLockState(lockScreen, record as Record<string, unknown> | null, isNew, newRecordParentLink);

  const [values, setValues] = useState<Values>(() => recordToValues(storeRecord, { clone: isClone }));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (isDirty) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza valores ao carregar registro/campos
    setValues(recordToValues(sourceRecord, { clone: isClone }));
    setIsDirty(false);
  }, [recordToValues, sourceRecord, isClone, isDirty]);

  const setFieldValue = useCallback((fieldKey: string, value: CustomFieldValue) => {
    setValues((prev) => setValueByPath(prev, fieldKey, value));
    setIsDirty(true);
    setFieldErrors((prev) => {
      if (!prev[fieldKey]) return prev;
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
  }, []);

  const applyValues = useCallback((next: Values) => {
    setValues(next);
    setIsDirty(true);
  }, []);

  /**
   * Meio-termo entre `setFieldValue` (um campo) e `applyValues` (substitui tudo): mescla um objeto
   * sobre os valores atuais, achatando caminhos aninhados. Usado pelos efeitos de `onChange`, que
   * preenchem vários campos de uma vez.
   */
  const mergeValues = useCallback((patch: Record<string, unknown>) => {
    if (Object.keys(patch).length === 0) return;
    setValues((prev) => applyResult(prev, patch));
    setIsDirty(true);
  }, []);

  useEffect(() => {
    const title = resolveTabTitle(record, isNew);
    if (title !== null) setTabTitle(tabKey, title);
  }, [record, isNew, resolveTabTitle, tabKey, setTabTitle]);

  const chrome = useEntityDetailChrome({
    recordId: record?.id ?? null,
    linkCollection: entityKey,
    deepLinkKey,
    cloneKey,
    remove: remove ?? (() => Promise.resolve()),
    onRemoved: () => closeTab(tabKey, activePanelId),
    removedMessage: removedMessage ?? '',
    removeErrorMessage: removeErrorMessage ?? '',
  });

  const notesController = useEntityNotes({ enabled: hasNotes && !!record, recordId: record?.id ?? null, port: notesPort });
  // Compartilhar no portal é editar o registro, e só existe onde a tela expõe documentos lá.
  const { can } = useAuthorization();
  const canShareInPortal = getDefinition(configScreenKey ?? entityKey)?.portal?.documents === true
    && can(collectionPermissionId(entityKey, 'update'));
  const [documentsReloadKey, setDocumentsReloadKey] = useState(0);
  const docsController = useEntityDocuments({
    enabled: hasDocuments && !!record,
    recordId: record?.id ?? null,
    port: documentsPort,
    canShareInPortal,
    reloadKey: documentsReloadKey,
  });

  // O endereço da superfície é o `sourceId` da tela que CONFIGURA o detalhe, pela mesma regra com que
  // `useEntityList` acha uma tela: o id universal, ou a chave quando a tela é anterior a ele.
  const screenSourceId = useMemo(() => {
    const screen = getDefinition(configScreenKey ?? entityKey);
    return screen ? (screen.sourceId ?? screen.id) : '';
  }, [getDefinition, configScreenKey, entityKey]);
  const childTabs = useRecordSurfaceTabs({ screenSourceId, record, collection: entityKey });

  const [isSaving, setIsSaving] = useState(false);

  /**
   * O rascunho carrega a aba a que pertence: aba nova é registro novo, e ler o par em vez de zerar o
   * id num efeito mantém a derivação pura.
   */
  const [draft, setDraft] = useState<{ tabKey: string; id: string } | null>(null);
  const draftRecordId = draft?.tabKey === tabKey ? draft.id : null;

  const ensureRecordId = useCallback((): string | null => {
    if (record) return record.id;
    if (draftRecordId) return draftRecordId;
    if (!newId) return null;
    const id = newId();
    setDraft({ tabKey, id });
    return id;
  }, [record, draftRecordId, newId, tabKey]);

  /**
   * `override` existe para o despacho de Actions: um `merge` seguido de `save` precisa gravar os
   * valores recém-mesclados, que ainda não passaram por um render quando o `save` é chamado.
   */
  const handleSave = useCallback(async (override?: Values) => {
    const saved = override ?? values;
    const invalid = validate(saved);
    if (invalid) { setFieldErrors(invalid.fieldErrors); notify(invalid.message, 'error'); return; }
    setFieldErrors({});
    if (!currentTenant) return;
    setIsSaving(true);
    try {
      if (isNew) {
        const created = await create(saved, draftRecordId);
        notify(messages.created, 'success');
        if (returnTabKey) {
          closeTab(tabKey, activePanelId);
          openTab(returnTabKey);
        } else if (afterCreate === 'close') {
          closeTab(tabKey, activePanelId);
        } else {
          const newTabKey = deepLinkKey(created.id);
          closeTab(tabKey, activePanelId);
          openTab(newTabKey);
          setTabTitle(newTabKey, created.title);
        }
      } else if (record) {
        await update(record.id, saved);
        notify(messages.updated, 'success');
        if (returnTabKey) {
          closeTab(tabKey, activePanelId);
          openTab(returnTabKey);
        } else {
          setTabTitle(tabKey, resolveTitleFromValues(saved));
        }
      }
    } catch (err) {
      console.error('[useEntityDetail save]', err);
      if (err instanceof RecordRulesError) {
        // A recusa da gravação (valor que já pertence a outro registro, chave sem valor) volta ao
        // campo que a pessoa precisa corrigir, como a validação do formulário faz.
        const rejected: Record<string, string> = {};
        err.issues.forEach((issue) => {
          rejected[issue.path] ??= label(issue.error, issue.errorParams);
        });
        setFieldErrors(rejected);
        notify(err.issues.map((issue) => `${label(issue.label)}: ${label(issue.error, issue.errorParams)}`).join('; '), 'error');
        return;
      }
      // A recusa com motivo (a janela de edição que fechou) diz o motivo; o resto, a frase da tela.
      notify(err instanceof LocalizedError ? label(err.message, err.messageParams) : messages.error, 'error');
    } finally {
      setIsSaving(false);
    }
  }, [validate, values, currentTenant, isNew, record, create, update, messages, deepLinkKey, resolveTitleFromValues, tabKey, activePanelId, closeTab, openTab, setTabTitle, notify, afterCreate, returnTabKey, draftRecordId, label]);

  const refetch = useCallback(async () => {
    const targetId = record?.id ?? null;
    const fresh = targetId && getById ? await getById(targetId) : null;
    if (fresh) setFetchedRecord(fresh);
    // A leitura do celular não acompanha a coleção: o registro que outra pessoa (ou o assistente) excluiu
    // continuaria na tela como se existisse.
    else if (readOnly && targetId && getById) setFetchedRecord(null);
    setValues(recordToValues(fresh ?? sourceRecord, { clone: isClone }));
    setIsDirty(false);
  }, [record, getById, recordToValues, sourceRecord, isClone, readOnly]);

  /** O fluxo da ação pode ter anexado um arquivo: recarregar o registro inclui os documentos dele. */
  const refreshFromAction = useCallback(async () => {
    setDocumentsReloadKey((current) => current + 1);
    await refetch();
  }, [refetch]);

  const viewActionIds = useMemo(() => {
    const screen = getDefinition(configScreenKey ?? entityKey);
    if (!screen) return [];
    return readOnly ? mobileRecordActions(screen, actions).map((action) => action.id) : screen.viewActionIds;
  }, [getDefinition, configScreenKey, entityKey, readOnly, actions]);

  const settleReading = useCallback(async (outcome: ActionOutcome) => {
    // O celular não assina a coleção: é por aqui que os números da tela inicial sabem que envelheceram (#163).
    storeEvents.emit(StoreEvents.RECORDS_UPDATED);
    if (outcomeNeedsForm(outcome)) notify(t('mobile.action.needs-form'), 'warning');
    if (outcome.commands.includes('close')) return;
    // A ação já terminou: não conseguir reler (ela pode ter tirado o registro do alcance de quem a
    // executou) não é falha dela.
    await refreshFromAction().catch((error: unknown) => console.warn('[useEntityDetail reread]', error));
  }, [notify, t, refreshFromAction]);

  /**
   * O host das ações de registro no CABEÇALHO. Um ponto só para todas as telas de detalhe: os
   * endereços de aba vêm do que a própria tela declarou (`deepLinkKey`/`cloneKey`), e não de uma
   * convenção que o comando teria de adivinhar.
   */
  const { open: openRecordDialog } = useRecordDialog();

  const runRecordCommand = useCallback(async (commandKey: string) => {
    if (!record) return;
    const command = recordActions.find((candidate) => candidate.metadata.key === commandKey);
    if (!command) return;
    await command.run({
      record: record as unknown as EntityRecord,
      collection: entityKey,
      screenKey: configScreenKey ?? entityKey,
      surface: 'detail',
      parent: null,
      t,
      recordTabKey: deepLinkKey(record.id),
      cloneTabKey: cloneKey(record.id),
      openTab,
      notify,
      patchRecord: (patch) => updateRecord(entityKey, record.id, patch),
      copyText: (text) => navigator.clipboard.writeText(text),
      openTagManager: chrome.openTagManager,
      requestDelete: chrome.requestDelete,
      openDialog: (component) => openRecordDialog({
        component,
        props: { record: record as unknown as EntityRecord, collection: entityKey, screenKey: configScreenKey ?? entityKey },
      }),
    });
  }, [record, recordActions, entityKey, configScreenKey, deepLinkKey, cloneKey, openTab, notify, updateRecord, chrome.openTagManager, chrome.requestDelete, openRecordDialog, t]);

  const screenActions = useScreenActions({
    runRecordCommand,
    screenKey: entityKey,
    collection: entityKey,
    actionIds: viewActionIds,
    values,
    record: (record as Record<string, unknown> | null) ?? null,
    recordId: record?.id ?? null,
    isNew,
    isDirty,
    save: handleSave,
    ...(readOnly
      ? { onSettled: settleReading }
      : {
        applyValues,
        setFieldErrors,
        clone: chrome.handleClone,
        remove: chrome.requestDelete,
        refresh: refreshFromAction,
      }),
    close: () => closeTab(tabKey, activePanelId),
    lock: lock.status,
  });

  return {
    lock,
    isNew,
    isDirty,
    record,
    recordNotFound,
    values,
    setFieldValue,
    mergeValues,
    fieldErrors,
    isSaving,
    handleSave,
    ensureRecordId,
    activeTab: chrome.activeTab,
    setActiveTab: chrome.setActiveTab,
    copyLinkDone: chrome.copyLinkDone,
    handleCopyDeepLink: chrome.handleCopyDeepLink,
    handleClone: chrome.handleClone,
    isTagManagerOpen: chrome.isTagManagerOpen,
    openTagManager: chrome.openTagManager,
    closeTagManager: chrome.closeTagManager,
    requestDelete: chrome.requestDelete,
    cancelDelete: chrome.cancelDelete,
    confirmDelete: chrome.confirmDelete,
    isDeleteOpen: chrome.isDeleteOpen,
    isDeleting: chrome.isDeleting,
    notesController,
    docsController,
    childTabs,
    screenActions,
    refetch,
  };
}
