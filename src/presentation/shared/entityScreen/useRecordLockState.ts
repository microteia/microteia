import { useMemo } from 'react';
import { composeRecordLockStatus } from '../../../domain/schema/recordLock';
import type { RecordLockPart, RecordLockScreen, RecordLockStatus } from '../../../domain/schema/recordLock';
import { useEditWindow } from './useEditWindow';
import type { EditWindowState } from './useEditWindow';
import { useParentRecordLock } from './useParentRecordLock';
import { useRecordLock } from './useRecordLock';
import type { RecordLockState } from './useRecordLock';

export interface RecordLockStates {
  editWindow: EditWindowState | null;
  /** A trava que a tela declara — a do estado próprio ou a do pai —, com o aviso do formulário. */
  recordLock: RecordLockState | null;
  /** A resposta composta: o que o cabeçalho oferece e o que as expressões de ação leem como `lock`. */
  status: RecordLockStatus;
}

const partOf = (state: RecordLockState | null): RecordLockPart | null =>
  state ? { locked: state.isLocked, canDelete: state.canDelete, canClone: state.canClone } : null;

/**
 * As travas do registro aberto num formulário (#124, #130): a janela de edição, a trava por estado e a do
 * pai, somadas numa resposta só. As três contas são as do domínio (`stateLockPart`, `parentLockPart`,
 * `isEditWindowOpen`) — as mesmas que o cartão e o portal fazem.
 *
 * `newRecordParentLink` é o vínculo com o pai de onde o formulário NOVO foi aberto (`{ <campo>: <id> }`):
 * na criação, a trava do pai é a única que conta.
 */
export const useRecordLockState = (
  screen: RecordLockScreen | null | undefined,
  stored: Record<string, unknown> | null | undefined,
  isNew: boolean,
  newRecordParentLink?: Record<string, unknown> | null,
): RecordLockStates => {
  const editWindow = useEditWindow(screen?.editWindow, stored?.createdAt, isNew);
  const stateLock = useRecordLock(screen?.lock, stored, isNew);
  const parentLock = useParentRecordLock(screen, isNew ? newRecordParentLink ?? null : stored);

  return useMemo(() => ({
    editWindow,
    recordLock: stateLock ?? parentLock,
    status: composeRecordLockStatus({
      state: partOf(stateLock),
      parent: partOf(parentLock),
      window: editWindow ? { locked: !editWindow.isOpen, canDelete: editWindow.canDelete, canClone: true } : null,
    }),
  }), [editWindow, stateLock, parentLock]);
};
