import { useActionRunGate } from '../recordActions/useActionRunGate';
import { useCallback, useMemo, useState } from 'react';
import { useActions } from '../../../stores/useActions';
import { useNotification } from '../../../stores/useNotification';
import { useAuthorization } from '../../../stores/useAuthorization';
import { setValueByPath } from '../../../domain/services/customFieldValues';
import { actionActiveState, isActionDisabled, isActionHidden } from '../../../domain/schema/actionExpression';
import type { RecordLockStatus } from '../../../domain/schema/recordLock';
import { useActionParameterPrompt } from './useActionParameterPrompt';
import type { ActionParameterPromptController } from './useActionParameterPrompt';
import { useExprViewer } from '../useExprViewer';
import { useActionReferences } from '../useActionReferences';
import type { ActionDefinition, ActionOutcome, ActionStatusCode, CustomFieldValue } from '../../../domain/entities';

import { useT, useLabel } from '../i18n/useT';

type Values = Record<string, CustomFieldValue>;

/**
 * Capacidades da tela que chamou. Um comando devolvido pelo workflow cujo callback esteja ausente é
 * simplesmente ignorado — a listagem, por exemplo, não tem formulário para `merge`.
 */
export interface ActionCommandTarget {
  applyValues?: (values: Values) => void;
  setFieldErrors?: (errors: Record<string, string>) => void;
  save?: (override?: Values) => Promise<void>;
  clone?: () => void;
  remove?: () => void;
  refresh?: () => void | Promise<void>;
  close?: () => void;
}

export interface ScreenActionTarget extends ActionCommandTarget {
  /**
   * Depois de CADA resposta, com os comandos dela já aplicados. É por onde a leitura do celular relê o
   * registro e diz que o resto só termina no formulário.
   */
  onSettled?: (outcome: ActionOutcome) => void | Promise<void>;
  /**
   * Executa um COMANDO do sistema (`copyLink`, `delete`, `manageTags`…) sobre o registro aberto.
   * Ausente, a tela não sabe executar comandos e as ações que dependem de um simplesmente não
   * aparecem — mesma tolerância dos demais callbacks: capacidade que falta é botão que não existe,
   * nunca botão que falha.
   */
  runRecordCommand?: (command: string) => void | Promise<void>;
  screenKey: string;
  /** A COLEÇÃO dos registros. Ausente, vale a chave da tela — só diferem em tela ligada a outra. */
  collection?: string;
  actionIds: string[];
  values: Record<string, unknown>;
  record: Record<string, unknown> | null;
  recordId: string | null;
  isNew: boolean;
  isDirty: boolean;
  /** As travas do registro, como as expressões as leem (`lock.locked`…). Ausente, o registro está livre. */
  lock?: RecordLockStatus;
}

export interface ScreenActionButton {
  key: string;
  iconKey: string;
  title: string;
  danger: boolean;
  disabled: boolean;
  /**
   * Estado do interruptor, quando a ação declara `activeWhen`: `true` ligado, `false` desligado.
   * `undefined` = ação comum, que só dispara — e o botão é o de sempre.
   */
  active?: boolean;
  onClick: () => void;
}

export interface ScreenActions {
  buttons: ScreenActionButton[];
  runningActionId: string | null;
  /** Action aguardando confirmação — a tela renderiza o `ConfirmModal` a partir daqui. */
  pendingAction: ActionDefinition | null;
  confirmPendingAction: () => void;
  cancelPendingAction: () => void;
  /** Pedido de parâmetros de uma ação que pergunta antes de executar. */
  parameterPrompt: ActionParameterPromptController;
  /** Um `hiddenWhen` avaliado no escopo das ações do registro — o do desenho do celular é a mesma expressão (#163). */
  isHiddenWhen: (expression: string | undefined) => boolean;
}

const STATUS_TONE: Record<ActionStatusCode, 'success' | 'warning' | 'error'> = {
  SUCCESS: 'success',
  WARNING: 'warning',
  ERROR: 'error',
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const toFieldValue = (value: unknown): CustomFieldValue => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? item : String(item)));
  return String(value);
};

/**
 * Achata o `result` do workflow em caminhos pontilhados, para que objetos aninhados cheguem aos campos
 * correspondentes via `setValueByPath`. Arrays são folhas (campos de múltipla escolha).
 */
const flattenResult = (source: Record<string, unknown>, prefix = ''): Values => {
  const out: Values = {};
  for (const [key, value] of Object.entries(source)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) Object.assign(out, flattenResult(value, path));
    else out[path] = toFieldValue(value);
  }
  return out;
};

export const applyResult = (base: Values, result: Record<string, unknown> | null): Values =>
  Object.entries(flattenResult(result ?? {})).reduce<Values>(
    (acc, [path, value]) => setValueByPath(acc, path, value),
    base,
  );

/**
 * Resolve o texto que o workflow devolveu em `status` — a mensagem e os erros por campo — pelo
 * catálogo do idioma corrente. Uma referência `@namespace/chave` vira a frase traduzida; texto comum
 * passa intacto, como em todo rótulo declarativo.
 */
export const localizeActionOutcome = (
  outcome: ActionOutcome,
  label: (value: string | null | undefined) => string,
): ActionOutcome => {
  const { status } = outcome;
  const fieldErrors = status.fieldErrors
    ? Object.fromEntries(Object.entries(status.fieldErrors).map(([path, message]) => [path, label(message)]))
    : undefined;
  return {
    ...outcome,
    status: fieldErrors
      ? { ...status, message: label(status.message), fieldErrors }
      : { ...status, message: label(status.message) },
  };
};

/**
 * Aplica os comandos devolvidos pelo workflow na ordem canônica. Comandos sem callback correspondente
 * são ignorados: a listagem, por exemplo, não tem formulário para `merge` nem aba para `close`.
 */
export const dispatchActionOutcome = async (
  outcome: ActionOutcome,
  baseValues: Values,
  target: ActionCommandTarget,
): Promise<void> => {
  const { status, result, commands } = outcome;
  if (status.fieldErrors && target.setFieldErrors) target.setFieldErrors(status.fieldErrors);
  // Um status de erro reporta e para: nada de gravar ou excluir em cima de uma falha declarada.
  if (status.code === 'ERROR') return;

  let next = baseValues;
  for (const command of commands) {
    switch (command) {
      case 'replace':
        next = applyResult({}, result);
        target.applyValues?.(next);
        break;
      case 'merge':
        next = applyResult(next, result);
        target.applyValues?.(next);
        break;
      case 'save':
        await target.save?.(next);
        break;
      case 'refresh':
        await target.refresh?.();
        break;
      case 'clone':
        target.clone?.();
        break;
      case 'delete':
        target.remove?.();
        break;
      case 'close':
        target.close?.();
        break;
    }
  }
};

/**
 * A resposta pede algo que só existe num FORMULÁRIO aberto: preencher campos sem gravá-los, duplicar ou
 * excluir. O `refresh` depois de um `merge` relê o registro por cima do que foi preenchido — ali nada ficou
 * por terminar, no computador também não.
 */
export const outcomeNeedsForm = ({ status, commands }: Pick<ActionOutcome, 'status' | 'commands'>): boolean => {
  if (status.code === 'ERROR') return false;
  const has = (...wanted: ActionOutcome['commands']): boolean => commands.some((command) => wanted.includes(command));
  return has('clone', 'delete') || (has('replace', 'merge') && !has('save', 'refresh'));
};

export const useScreenActions = (target: ScreenActionTarget): ScreenActions => {
  const {
    screenKey, collection: targetCollection, actionIds, values, record, recordId, isNew, isDirty, lock,
    applyValues, setFieldErrors, save, clone, remove, refresh, close, runRecordCommand, onSettled,
  } = target;

  const { getActionsByIds, runAction } = useActions();
  const { notify } = useNotification();
  const t = useT('core.records');
  const label = useLabel();
  const { effectivePermissions } = useAuthorization();
  const viewer = useExprViewer();
  const references = useActionReferences();

  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<ActionDefinition | null>(null);

  const missingToRun = useActionRunGate();
  const available = useMemo(
    () => getActionsByIds(actionIds).filter((action) => missingToRun(action) === null),
    [getActionsByIds, actionIds, missingToRun],
  );

  const exprContext = useMemo(() => ({
    values,
    record,
    isNew,
    isDirty,
    permissions: effectivePermissions,
    entity: targetCollection ?? screenKey,
    // O cabeçalho do registro aberto — a superfície em que uma ação sempre coube.
    surface: 'detail' as const,
    user: viewer,
    references,
    lock,
  }), [values, record, isNew, isDirty, effectivePermissions, targetCollection, screenKey, viewer, references, lock]);

  const execute = useCallback(async (
    action: ActionDefinition,
    params?: Record<string, unknown>,
  ) => {
    setRunningActionId(action.id);
    try {
      // Ação que executa um COMANDO do sistema não vai ao servidor: é operação de tela.
      if (action.command) {
        await runRecordCommand?.(action.command);
        return;
      }
      const response = await runAction({
        actionId: action.id,
        source: screenKey,
        context: values,
        recordId,
        isNew,
        params,
      });

      if (response.error || !response.outcome) {
        notify(response.error ? label(response.error, response.errorParams) : t('action.run-failed'), 'error');
        return;
      }

      const outcome = localizeActionOutcome(response.outcome, label);
      const { status } = outcome;
      if (status.message) notify(status.message, STATUS_TONE[status.code]);

      await dispatchActionOutcome(outcome, values as Values, {
        applyValues, setFieldErrors, save, clone, remove, refresh, close,
      });
      await onSettled?.(outcome);
    } catch (error) {
      console.error('[useScreenActions]', error);
      notify(t('action.run-failed'), 'error');
    } finally {
      setRunningActionId(null);
    }
  }, [runAction, screenKey, values, recordId, isNew, notify, setFieldErrors, applyValues, save, refresh, clone, remove, close, runRecordCommand, onSettled, t, label]);

  const parameterPrompt = useActionParameterPrompt();

  /** Pergunta os parâmetros, se a ação os pedir; senão dispara direto. */
  const runOrAsk = useCallback((action: ActionDefinition) => {
    const asked = parameterPrompt.request(action, exprContext, (params) => void execute(action, params));
    if (!asked) void execute(action);
  }, [parameterPrompt, exprContext, execute]);

  const requestRun = useCallback((action: ActionDefinition) => {
    if (action.confirmMessage && action.confirmMessage.trim() !== '') {
      setPendingAction(action);
      return;
    }
    runOrAsk(action);
  }, [runOrAsk]);

  const confirmPendingAction = useCallback(() => {
    if (!pendingAction) return;
    const action = pendingAction;
    setPendingAction(null);
    runOrAsk(action);
  }, [pendingAction, runOrAsk]);

  const cancelPendingAction = useCallback(() => setPendingAction(null), []);

  const buttons = useMemo<ScreenActionButton[]>(
    () => available
      // Ação de comando numa tela que não sabe executá-lo não vira botão morto: some.
      .filter((action) => !action.command || !!runRecordCommand)
      .filter((action) => !isActionHidden(action.hiddenWhen, exprContext))
      .map((action) => ({
        key: action.id,
        iconKey: action.icon,
        title: label(action.title),
        danger: action.danger,
        disabled: runningActionId !== null || parameterPrompt.loading || isActionDisabled(action.disabledWhen, exprContext),
        active: actionActiveState(action.activeWhen, exprContext),
        onClick: () => requestRun(action),
      })),
    [available, exprContext, runningActionId, parameterPrompt.loading, requestRun, runRecordCommand, label],
  );

  const isHiddenWhen = useCallback(
    (expression: string | undefined): boolean => !!expression?.trim() && isActionHidden(expression, exprContext),
    [exprContext],
  );

  return { buttons, runningActionId, pendingAction, confirmPendingAction, cancelPendingAction, parameterPrompt, isHiddenWhen };
};
