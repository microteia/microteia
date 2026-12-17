import { useEffect, useMemo, useRef } from 'react';
import { useViewDynamicRecordViewModel } from '../../../../pages/ViewDynamicRecord/ViewDynamicRecord.viewmodel';
import type { ViewDynamicRecordViewModel } from '../../../../pages/ViewDynamicRecord/ViewDynamicRecord.viewmodel';
import { useAuthorization } from '../../../../../stores/useAuthorization';
import { screenReadPermission } from '../../../../../domain/services/screenDataCollection';
import { useLabel, useT } from '../../../../shared/i18n/useT';
import type { EntityDocumentsController } from '../../../../shared/entityScreen/types';

export interface MobileRecordTab {
  key: string;
  label: string;
}

export interface MobileRecordViewModel {
  status: 'loading' | 'unavailable' | 'forbidden' | 'not-found' | 'ready';
  detail: ViewDynamicRecordViewModel;
  title: string;
  tabs: MobileRecordTab[];
  docsController: EntityDocumentsController;
}

/**
 * A LEITURA de um registro no celular. Os valores, as regras de esconder campo, as travas e as abas são os
 * mesmos do formulário do computador; como os dados aparecem é de `RecordReading`.
 */
export const useMobileRecordViewModel = (tabKey: string, active: boolean): MobileRecordViewModel => {
  const detail = useViewDynamicRecordViewModel(tabKey, { readOnly: true });
  const { can } = useAuthorization();
  const t = useT('core.ui');
  const label = useLabel();
  const { definition, record, reread } = detail;

  // Quem volta a esta tela pode ter acabado de pedir a alteração ao assistente: o que estava embaixo,
  // montado, mostra o valor de antes. Uma leitura, e só na volta.
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const returned = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (returned) reread().catch((error: unknown) => console.warn('[MobileRecord reread]', error));
  }, [active, reread]);

  const tabs = useMemo<MobileRecordTab[]>(() => [
    { key: 'data', label: t('tab.data') },
    ...(definition?.hasNotes ? [{ key: 'notes', label: t('tab.notes') }] : []),
    ...(definition?.hasDocuments ? [{ key: 'documents', label: t('tab.documents') }] : []),
    ...detail.childTabs.filter((tab) => tab.mobile).map((tab) => ({ key: tab.key, label: tab.label })),
  ], [definition, detail.childTabs, t]);

  // Compartilhar no portal muda o documento: é alteração, e fica no computador como as outras.
  const docsController = useMemo(
    () => ({ ...detail.docsController, canShareInPortal: false }),
    [detail.docsController],
  );

  const status = ((): MobileRecordViewModel['status'] => {
    if (!definition || !detail.isAvailable) return detail.isLoadingDefinition ? 'loading' : 'unavailable';
    if (!can(screenReadPermission(definition))) return 'forbidden';
    if (detail.recordNotFound) return 'not-found';
    return record ? 'ready' : 'loading';
  })();

  return {
    status,
    detail,
    title: detail.recordTitle || label(definition?.titleSingular),
    tabs,
    docsController,
  };
};
