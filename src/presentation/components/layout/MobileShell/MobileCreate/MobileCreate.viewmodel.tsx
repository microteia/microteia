import { useCallback, useMemo } from 'react';
import { useViewDynamicRecordViewModel } from '../../../../pages/ViewDynamicRecord/ViewDynamicRecord.viewmodel';
import type { ViewDynamicRecordViewModel } from '../../../../pages/ViewDynamicRecord/ViewDynamicRecord.viewmodel';
import { readMobileCreate } from '../../../../../domain/schema/ui/mobileScreen';
import type { FieldDefinition } from '../../../../../domain/entities';
import { mobileCreateFields } from './mobileCreateFields';

export interface MobileCreateViewModel {
  /** `blocked`: sem `<coleção>.create`, ou o pai já não aceita alteração — o mesmo que esconde o "Novo". */
  status: 'loading' | 'unavailable' | 'blocked' | 'ready';
  detail: ViewDynamicRecordViewModel;
  fields: FieldDefinition[];
  save: () => void;
}

/**
 * O registro novo no celular (#165): o MESMO formulário do computador — validação, regras, valores padrão,
 * códigos gerados, vínculo com o pai e container —, numa coluna e com os campos que a tela escolheu.
 */
export const useMobileCreateViewModel = (tabKey: string): MobileCreateViewModel => {
  const detail = useViewDynamicRecordViewModel(tabKey, { phoneCreate: true });
  const { definition, sortedFields, fieldErrors, handleSave } = detail;
  const create = useMemo(() => readMobileCreate(definition?.mobile), [definition?.mobile]);

  const fields = useMemo(
    () => (create ? mobileCreateFields(sortedFields, create, fieldErrors) : sortedFields),
    [create, sortedFields, fieldErrors],
  );

  const save = useCallback(() => {
    handleSave().catch((error: unknown) => console.error('[MobileCreate save]', error));
  }, [handleSave]);

  const status = ((): MobileCreateViewModel['status'] => {
    if (!definition || !detail.isAvailable) return detail.isLoadingDefinition ? 'loading' : 'unavailable';
    if (!create) return 'unavailable';
    return detail.canSave ? 'ready' : 'blocked';
  })();

  return { status, detail, fields, save };
};
