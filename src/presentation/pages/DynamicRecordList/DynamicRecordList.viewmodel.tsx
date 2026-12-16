import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../../../stores/useWorkspace';
import { useRecordListViewModel } from '../../shared/entityScreen/useRecordListViewModel';
import type { RecordListViewModel } from '../../shared/entityScreen/useRecordListViewModel';
import { parseDynamicTabKey } from '../../../shared/constants/dynamicScreenKeys';
import { useLabel } from '../../shared/i18n/useT';
import { useAggregateBackfillNotice, useRollupBackfillNotice } from '../../shared/entityScreen/useAggregateBackfillNotice';
import { useRecordSearchReconcile } from '../../shared/entityScreen/useRecordSearchReconcile';
import { useRecordKeyAdoptionNotice } from '../../shared/entityScreen/useRecordKeyAdoptionNotice';
import { useMemberVisibilityNotice } from '../../shared/entityScreen/useMemberVisibilityNotice';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useWorkspaceDevice } from '../../../stores/useWorkspaceDevice';
import { PERMISSION_RECORD_IMPORT_RUN, importPermissionId } from '../../../domain/schema/access';

export interface DynamicRecordListNotice {
  message: string;
  variant: 'info' | 'warning';
}

export interface DynamicRecordListViewModel extends RecordListViewModel {
  /** O que o recálculo dos agregados e a adoção das chaves desta tela têm a dizer — ou nada. */
  notices: DynamicRecordListNotice[];
  /**
   * A importação por arquivo: na tela que a declara (`allowImport`), para quem tem `record-import.run`,
   * `<coleção>.import` e pode criar OU alterar nela. Cada linha ainda cobra a permissão do que ela fizer —
   * aqui é só não oferecer o que viria todo recusado. Presa ao container de trabalho (#119), quem a oferece
   * é o `recordImport` da lista, que o `RecordListSurface` já põe — este botão daria a importação sem o vínculo.
   */
  canImport: boolean;
  importOpen: boolean;
  openImport: () => void;
  closeImport: () => void;
  screenTitle: string;
}

/** Listagem de uma tela customizada em janela própria: só resolve a aba e delega ao núcleo. */
export const useDynamicRecordListViewModel = (tabKey: string): DynamicRecordListViewModel => {
  const { setTabTitle } = useWorkspace();
  const label = useLabel();
  const screenKey = useMemo(() => parseDynamicTabKey(tabKey)?.screenKey ?? '', [tabKey]);

  const vm = useRecordListViewModel({ screenKey, savedFiltersKey: tabKey, paginate: true });
  const definition = vm.definition;
  const backfillNotice = useAggregateBackfillNotice(definition);
  const rollupNotice = useRollupBackfillNotice(definition);
  useRecordSearchReconcile(definition);
  const keyNotices = useRecordKeyAdoptionNotice(definition);
  const visibilityNotice = useMemberVisibilityNotice(definition);
  const notices = useMemo(
    () => [
      ...(visibilityNotice ? [visibilityNotice] : []),
      ...(backfillNotice ? [backfillNotice] : []),
      ...(rollupNotice ? [rollupNotice] : []),
      ...keyNotices,
    ],
    [visibilityNotice, backfillNotice, rollupNotice, keyNotices],
  );

  useEffect(() => {
    if (definition) setTabTitle(tabKey, label(definition.titlePlural));
  }, [definition, tabKey, setTabTitle, label]);

  const { can } = useAuthorization();
  // Importar é gravação em lote, com um mapeamento que não cabe no celular.
  const onPhone = useWorkspaceDevice() === 'phone';
  const [importOpen, setImportOpen] = useState(false);
  const openImport = useCallback(() => setImportOpen(true), []);
  const closeImport = useCallback(() => setImportOpen(false), []);

  return {
    ...vm,
    notices,
    canImport: !onPhone
      && !vm.recordImport
      && definition?.allowImport === true
      && can(PERMISSION_RECORD_IMPORT_RUN)
      && can(importPermissionId(vm.collection))
      && (vm.canCreate || vm.canUpdate),
    importOpen,
    openImport,
    closeImport,
    screenTitle: definition ? label(definition.titlePlural) : '',
  };
};
