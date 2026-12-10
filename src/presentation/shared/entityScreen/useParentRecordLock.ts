import { useEffect, useMemo, useState } from 'react';
import {
  parentIdOf,
  parentLockPart,
  readParentRecordLock,
  recordLockParentOf,
} from '../../../domain/schema/recordLock';
import { makeGetRecordByIdUseCase } from '../../../domain/usecases/records/GetRecordByIdUseCase';
import { useDI } from '../../../infrastructure/di/useDI';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useTenant } from '../../../stores/useTenant';
import { useLabel, useT } from '../i18n/useT';
import type { RecordLockState } from './useRecordLock';

export interface ParentRecordLockScreen {
  lock?: unknown;
  parentEntity?: string | null;
  parentFieldKey?: string | null;
}

interface LoadedParent {
  key: string;
  record: Record<string, unknown> | null;
}

/**
 * A trava que o filho HERDA do pai (`lock: { fromParent: true }`, #124): a linha da fatura lançada não
 * se altera nem se exclui, e nenhuma linha nova entra nela. `null` quando a tela não segue o pai.
 *
 * O pai é lido do `record` que o chamador passa — o gravado, na edição; na criação, só o pai de onde o
 * formulário foi aberto. Os valores digitados não entram: escolher um pai travado no seletor deixaria o
 * formulário somente leitura sem caminho de volta, e a gravação seria recusada de todo jeito.
 *
 * Lido uma vez por pai, não assinado: é aviso, e quem decide é a regra do Firestore sobre o pai gravado.
 */
export const useParentRecordLock = (
  screen: ParentRecordLockScreen | null | undefined,
  record: Record<string, unknown> | null | undefined,
): RecordLockState | null => {
  const t = useT('core.records');
  const label = useLabel();
  const { currentTenant } = useTenant();
  const { recordRepository } = useDI();
  const { getDefinition } = useScreenDefinitions();
  const getById = useMemo(() => makeGetRecordByIdUseCase(recordRepository), [recordRepository]);

  const declaration = screen?.lock;
  const lock = useMemo(() => readParentRecordLock(declaration), [declaration]);
  const parent = lock ? recordLockParentOf(screen?.parentEntity, screen?.parentFieldKey) : null;
  const parentCollection = parent?.collection ?? null;
  const parentId = parent ? parentIdOf(record, parent.field) : null;
  const tenantId = currentTenant?.id ?? null;
  const key = parentCollection && parentId && tenantId ? `${tenantId}/${parentCollection}/${parentId}` : null;

  const [loaded, setLoaded] = useState<LoadedParent | null>(null);
  useEffect(() => {
    if (!key || !tenantId || !parentCollection || !parentId) return undefined;
    let active = true;
    getById.execute(tenantId, parentCollection, parentId)
      .then((found) => { if (active) setLoaded({ key, record: found as Record<string, unknown> | null }); })
      .catch(() => { if (active) setLoaded({ key, record: null }); });
    return () => { active = false; };
  }, [key, tenantId, parentCollection, parentId, getById]);

  const parentDeclaration = parentCollection ? getDefinition(parentCollection)?.lock : undefined;
  const parentStored = loaded && loaded.key === key ? loaded.record : null;

  return useMemo(() => {
    const part = lock ? parentLockPart(declaration, parentDeclaration, parentStored) : null;
    if (!lock || !part) return null;
    const fallback = lock.malformed ? t('record-lock.locked') : t('record-lock.parent-locked');
    return {
      isLocked: part.locked,
      canDelete: part.canDelete,
      canClone: part.canClone,
      notice: lock.message ? label(lock.message) : fallback,
    };
  }, [lock, declaration, parentDeclaration, parentStored, t, label]);
};
