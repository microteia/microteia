import { useMemo } from 'react';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';
import { readCardTemplate } from '../../../../domain/schema/ui/cardTemplate';
import { readMobileCreate } from '../../../../domain/schema/ui/mobileScreen';
import type { CardTemplate } from '../../../../domain/schema/ui/cardTemplate';
import type { ScreenDefinition } from '../../../../domain/entities';
import type { RecordCardAction, RecordListViewModel } from '../../../shared/entityScreen/useRecordListViewModel';

export interface ListSurfaceViewModel {
  vm: RecordListViewModel;
  onPhone: boolean;
  /** O cartão declarado pela tela: no celular, o `mobile.card`; sem ele, e no computador, o `cardTemplate`. */
  cardTemplate: CardTemplate | null;
  /** O botão "Novo". A prop de quem usa a superfície só restringe; no celular, ela não o liga sozinha. */
  canCreate: boolean;
}

const NO_ACTIONS: RecordCardAction[] = [];

/**
 * A lista como a casca a mostra. No celular ela é LEITURA (#157): sem importar nem agir pelo cartão, porque
 * o formulário a que esses gestos levam não existe lá. Criar é a exceção da tela que declarou
 * `mobile.create` (#165) — com a mesma permissão e a mesma trava do pai que valem no computador. Vale para a
 * lista da tela e para a da aba do pai, que são esta mesma superfície.
 */
export const useListSurfaceViewModel = (
  vm: RecordListViewModel,
  definition: ScreenDefinition,
  canCreateProp?: boolean,
): ListSurfaceViewModel => {
  const onPhone = useWorkspaceDevice() === 'phone';
  const createsOnPhone = readMobileCreate(definition.mobile) !== null;
  const mobileCard = onPhone ? definition.mobile?.card : null;
  const cardTemplate = useMemo(
    () => mobileCard ?? readCardTemplate(definition.cardTemplate),
    [mobileCard, definition.cardTemplate],
  );
  return useMemo(() => {
    const surfaceVm = onPhone ? { ...vm, canCreate: vm.canCreate && createsOnPhone, recordImport: null, getCardActions: () => NO_ACTIONS } : vm;
    return {
      onPhone,
      cardTemplate,
      vm: surfaceVm,
      canCreate: onPhone ? canCreateProp !== false && surfaceVm.canCreate : canCreateProp ?? vm.canCreate,
    };
  }, [vm, onPhone, cardTemplate, createsOnPhone, canCreateProp]);
};
