import { useMemo } from 'react';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';
import { readCardTemplate } from '../../../../domain/schema/ui/cardTemplate';
import type { CardTemplate } from '../../../../domain/schema/ui/cardTemplate';
import type { ScreenDefinition } from '../../../../domain/entities';
import type { RecordCardAction, RecordListViewModel } from '../../../shared/entityScreen/useRecordListViewModel';

export interface ListSurfaceViewModel {
  vm: RecordListViewModel;
  onPhone: boolean;
  /** O cartão declarado pela tela: no celular, o `mobile.card`; sem ele, e no computador, o `cardTemplate`. */
  cardTemplate: CardTemplate | null;
}

const NO_ACTIONS: RecordCardAction[] = [];

/**
 * A lista como a casca a mostra. No celular ela é LEITURA (#157): sem criar, importar nem agir pelo cartão,
 * porque o formulário a que esses gestos levam não existe lá. Vale para a lista da tela e para a da aba do
 * pai, que são esta mesma superfície.
 */
export const useListSurfaceViewModel = (vm: RecordListViewModel, definition: ScreenDefinition): ListSurfaceViewModel => {
  const onPhone = useWorkspaceDevice() === 'phone';
  const mobileCard = onPhone ? definition.mobile?.card : null;
  const cardTemplate = useMemo(
    () => mobileCard ?? readCardTemplate(definition.cardTemplate),
    [mobileCard, definition.cardTemplate],
  );
  return useMemo(() => ({
    onPhone,
    cardTemplate,
    vm: onPhone ? { ...vm, canCreate: false, recordImport: null, getCardActions: () => NO_ACTIONS } : vm,
  }), [vm, onPhone, cardTemplate]);
};
