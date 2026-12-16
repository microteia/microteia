import { useMemo } from 'react';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';
import type { RecordCardAction, RecordListViewModel } from '../../../shared/entityScreen/useRecordListViewModel';

export interface ListSurfaceViewModel {
  vm: RecordListViewModel;
  onPhone: boolean;
}

const NO_ACTIONS: RecordCardAction[] = [];

/**
 * A lista como a casca a mostra. No celular ela é LEITURA (#157): sem criar, importar nem agir pelo cartão,
 * porque o formulário a que esses gestos levam não existe lá. Vale para a lista da tela e para a da aba do
 * pai, que são esta mesma superfície.
 */
export const useListSurfaceViewModel = (vm: RecordListViewModel): ListSurfaceViewModel => {
  const onPhone = useWorkspaceDevice() === 'phone';
  return useMemo(() => ({
    onPhone,
    vm: onPhone ? { ...vm, canCreate: false, recordImport: null, getCardActions: () => NO_ACTIONS } : vm,
  }), [vm, onPhone]);
};
