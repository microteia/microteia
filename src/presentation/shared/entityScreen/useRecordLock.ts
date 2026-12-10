import { useMemo } from 'react';
import { readRecordLock, stateLockPart } from '../../../domain/schema/recordLock';
import { useLabel, useT } from '../i18n/useT';

export interface RecordLockState {
  /** O registro GRAVADO está no estado que a tela trava. */
  isLocked: boolean;
  canDelete: boolean;
  canClone: boolean;
  /** O aviso do formulário: a frase que a tela declara, ou a do kernel. */
  notice: string;
}

/**
 * A trava por estado do registro aberto no formulário (#124). `null` quando a tela não declara trava,
 * ou quando o registro ainda não existe — criar nunca é barrado por ela.
 *
 * Lê o registro como está GRAVADO (`sourceRecord`), não os valores do formulário: mudar o estado no
 * formulário não trava nada até a gravação, e é a regra do Firestore — sobre o mesmo documento — que
 * decide o que passa.
 */
export const useRecordLock = (
  declaration: unknown,
  stored: Record<string, unknown> | null | undefined,
  isNew: boolean,
): RecordLockState | null => {
  const t = useT('core.records');
  const label = useLabel();
  const lock = useMemo(() => (isNew ? null : readRecordLock(declaration)), [declaration, isNew]);

  return useMemo(() => {
    const part = lock ? stateLockPart(declaration, stored) : null;
    if (!lock || !part) return null;
    const declared = !lock.malformed ? lock.spec.message : undefined;
    return {
      isLocked: part.locked,
      canDelete: part.canDelete,
      canClone: part.canClone,
      notice: declared ? label(declared) : t('record-lock.locked'),
    };
  }, [lock, declaration, stored, t, label]);
};
