import { useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useActions } from '../../../../stores/useActions';
import { useAuth } from '../../../../stores/useAuth';
import { useLookups } from '../../../../stores/useLookups';
import { useScreenDefinitions } from '../../../../stores/useScreenDefinitions';
import { useTenant } from '../../../../stores/useTenant';
import { useWorkflowStore } from '../../../../stores/useWorkflowStore';
import { makeGetRecordByIdUseCase } from '../../../../domain/usecases/records/GetRecordByIdUseCase';
import { readValueByPath, sortFieldsByOrder } from '../../../../domain/services/customFieldValues';
import { screenDataCollection } from '../../../../domain/services/screenDataCollection';
import { DOCUMENT_TYPES_COLLECTION } from '../../../../domain/schema/agent/agentDocument';
import type { AssistantPendingCall } from '../../../../domain/schema/assistant/assistantConversation';
import type { WorkflowTask } from '../../../../domain/schema/workflowTask';
import type { EntityRecord, FieldDefinition } from '../../../../domain/entities';
import { useCustomFieldListing } from '../../../hooks/useCustomFieldListing';
import { useRecordIdentityText } from '../../../shared/entityScreen/useRecordIdentityText';
import { useEnsureReferencedRecords } from '../../../shared/useEnsureReferencedRecords';
import { useEntityFormFields, useResolvedFields } from '../../../shared/useEntityFormFields';
import { useLabel, useT } from '../../../shared/i18n/useT';
import { entryText, parameterField, referencedValues, writtenEntries } from '../approvalDescription';
import type { ApprovalEntry } from '../approvalDescription';
import { contextLabel, prettyInput } from '../assistantItems';

export interface AssistantApprovalRow {
  key: string;
  label: string;
  /** O valor gravado hoje. `null` quando não há o que comparar: registro novo, parâmetro, valor igual. */
  before: string | null;
  after: string;
  unchanged: boolean;
}

export interface AssistantApprovalCallProps {
  call: AssistantPendingCall;
  /** O nome da ferramenta, já traduzido. */
  toolLabel: string;
  /** O nome com que o arquivo a anexar foi enviado na conversa. */
  fileName?: string | null;
}

export interface AssistantApprovalCallViewModel {
  /** Sobre o que a chamada age: o registro, a ação, a automação ou a tarefa. */
  target: string | null;
  /** O registro em que a ação roda. */
  on: string | null;
  rows: AssistantApprovalRow[];
  note: string | null;
  /** A exclusão não se desfaz, e o aviso dela é outro. */
  dangerous: boolean;
  raw: string;
  /** Nada acima descreve a chamada: o conteúdo cru já nasce aberto. */
  rawOpen: boolean;
}

type ReadState = { key: string; record: EntityRecord | null; failed: boolean };

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const objectOf = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});

const NO_FIELDS: FieldDefinition[] = [];

/**
 * O que uma chamada que espera aprovação vai fazer, nas palavras da tela: o campo pelo rótulo, o valor de
 * hoje e o novo. É montado AQUI, e não no servidor, porque é daqui que saem o nome de um registro apontado, o
 * rótulo de uma opção e o formato de um valor — e porque a leitura passa pelas regras de quem vai aprovar.
 */
export const useAssistantApprovalCallViewModel = (
  { call, fileName = null }: AssistantApprovalCallProps,
): AssistantApprovalCallViewModel => {
  const { recordRepository, workflowTaskRepository } = useDI();
  const { user } = useAuth();
  const { currentTenant } = useTenant();
  const { dynamicScreens } = useScreenDefinitions();
  const { getAction } = useActions();
  const { workflows } = useWorkflowStore();
  const { getOptions } = useLookups();
  const documentTypes = getOptions(DOCUMENT_TYPES_COLLECTION);
  const t = useT('core.assistant');
  const label = useLabel();
  const { name, input } = call;

  const tenantId = currentTenant?.id ?? '';
  const userId = user?.id ?? '';
  const collection = textOf(input.collection);
  const recordId = textOf(input.id) || textOf(input.recordId);
  const writesRecord = name === 'create_record' || name === 'update_record';

  const screen = useMemo(
    () => (collection
      ? dynamicScreens.find((candidate) => candidate.id === collection)
        ?? dynamicScreens.find((candidate) => screenDataCollection(candidate) === collection)
        ?? null
      : null),
    [dynamicScreens, collection],
  );
  const physicalCollection = screen ? screenDataCollection(screen) : '';

  const action = name === 'run_action' ? getAction(textOf(input.action)) ?? null : null;
  const workflowId = name === 'run_workflow' ? textOf(input.workflow) : action?.workflowId ?? '';
  const workflow = workflowId ? workflows.find((candidate) => candidate.id === workflowId) ?? null : null;

  // Os campos da tela primeiro; os que só outra visão da mesma coleção declara, depois.
  const collectionFields = useEntityFormFields(physicalCollection).fields;
  const declaredFields = useMemo<FieldDefinition[]>(() => {
    if (!writesRecord) return (workflow?.parameters ?? []).flatMap((parameter) => parameterField(parameter) ?? []);
    const own = sortFieldsByOrder(screen?.fields ?? NO_FIELDS);
    const ownKeys = new Set(own.map((field) => field.key));
    return [...own, ...collectionFields.filter((field) => !ownKeys.has(field.key))];
  }, [writesRecord, workflow, screen, collectionFields]);
  const fields = useResolvedFields(declaredFields);
  const { displayValue } = useCustomFieldListing(fields);

  const identityFields = useResolvedFields(useMemo(() => screen?.fields ?? NO_FIELDS, [screen]));
  const identityListing = useCustomFieldListing(identityFields);
  const { titleOf } = useRecordIdentityText(screen, identityFields, identityListing.displayValue);

  const readKey = physicalCollection && recordId ? `${tenantId}/${physicalCollection}/${recordId}` : '';
  const [read, setRead] = useState<ReadState | null>(null);
  const getById = useMemo(() => makeGetRecordByIdUseCase(recordRepository), [recordRepository]);
  useEffect(() => {
    if (!readKey) return undefined;
    let cancelled = false;
    const settle = (record: EntityRecord | null): void => {
      if (!cancelled) setRead({ key: readKey, record, failed: record === null });
    };
    getById.execute(tenantId, physicalCollection, recordId).then(settle).catch(() => settle(null));
    return () => { cancelled = true; };
  }, [readKey, getById, tenantId, physicalCollection, recordId]);
  const current = read?.key === readKey ? read : null;
  const record = current?.record ?? null;

  const taskId = name === 'complete_task' ? textOf(input.taskId) : '';
  const [tasks, setTasks] = useState<WorkflowTask[]>([]);
  useEffect(() => {
    if (!taskId || !tenantId || !userId) return undefined;
    return workflowTaskRepository.subscribeToMyOpenTasks(tenantId, userId, setTasks);
  }, [taskId, tenantId, userId, workflowTaskRepository]);
  const task = tasks.find((candidate) => candidate.id === taskId) ?? null;

  const entries = useMemo<ApprovalEntry[]>(
    () => writtenEntries(objectOf(writesRecord ? input.data : input.params), fields),
    [writesRecord, input, fields],
  );
  const pointing = useMemo(
    () => [referencedValues(null, entries), ...(record ? [referencedValues(record, entries)] : [])],
    [entries, record],
  );
  useEnsureReferencedRecords(pointing, fields);
  const namedBy = useMemo(() => (record ? [record as unknown as Record<string, unknown>] : []), [record]);
  useEnsureReferencedRecords(namedBy, identityFields);

  const rows = useMemo<AssistantApprovalRow[]>(() => {
    if (taskId) {
      const outcome = textOf(input.outcome);
      const comment = textOf(input.comment);
      return [
        {
          key: 'outcome',
          label: t('approval.task.outcome'),
          before: null,
          after: label(task?.outcomes.find((candidate) => candidate.key === outcome)?.label) || outcome,
          unchanged: false,
        },
        ...(comment ? [{ key: 'comment', label: t('approval.task.comment'), before: null, after: comment, unchanged: false }] : []),
      ];
    }
    if (name === 'attach_document') {
      const renamed = textOf(input.fileName);
      const sent = fileName ?? textOf(input.uploadId);
      const type = textOf(input.type);
      const description = textOf(input.description);
      const row = (key: string, after: string, before: string | null = null): AssistantApprovalRow =>
        ({ key, label: t(`approval.document.${key}`), before, after, unchanged: false });
      return [
        row('file', renamed || sent, renamed && renamed !== sent ? sent : null),
        ...(type ? [row('type', label(documentTypes.find((one) => one.key === type)?.label) || type)] : []),
        ...(description ? [row('description', description)] : []),
      ];
    }
    const empty = t('approval.empty-value');
    const stored = name === 'update_record' ? record : null;
    return entries.map((entry) => {
      const after = entryText(entry, displayValue, empty);
      const before = stored
        ? entryText({ ...entry, value: readValueByPath(stored as object, entry.key) }, displayValue, empty)
        : null;
      return {
        key: entry.key,
        label: entry.field?.label || entry.key,
        before: before === after ? null : before,
        after,
        unchanged: before === after,
      };
    });
  }, [taskId, task, input, name, fileName, documentTypes, record, entries, displayValue, t, label]);

  const recordName = screen
    ? contextLabel({
      screen: label(screen.titleSingular),
      title: recordId ? (record && titleOf(record)) || recordId : undefined,
    })
    : null;
  const deed = action ? label(action.title) : workflow ? label(workflow.name) : task ? label(task.title) : null;
  const runs = name === 'run_action' || name === 'run_workflow' || name === 'complete_task';

  const note = ((): string | null => {
    if (name === 'delete_record') return t('approval.delete');
    if (name !== 'update_record' || !current?.failed) return null;
    return t('approval.unreadable');
  })();

  const described = runs ? deed !== null : recordName !== null && (writesRecord || name === 'delete_record' || name === 'attach_document');
  return {
    target: runs ? deed : recordName,
    on: runs ? recordName : null,
    rows,
    note,
    dangerous: name === 'delete_record',
    raw: prettyInput(input),
    rawOpen: !described,
  };
};
