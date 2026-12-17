import { useMemo } from 'react';
import type { ReportDefinitionStoreState } from '../../../../../stores/useReportDefinitions';
import { useLocaleFormat, useT } from '../../../../shared/i18n/useT';
import { useFreshReports } from '../../../../shared/report/useFreshReports';

export interface MobileHomeViewModel {
  /** Os relatórios dos widgets daqui, que só rodam com a tela inicial à vista (`useFreshReports`). */
  reports: ReportDefinitionStoreState;
  /** A hora dos números, ou `null` quando nenhum widget mostra relatório. */
  updatedAt: string | null;
  refreshLabel: string;
  refresh: () => void;
}

export const useMobileHomeViewModel = (active: boolean): MobileHomeViewModel => {
  const t = useT('core.ui');
  const { formatDateTime } = useLocaleFormat();
  const { store, ranAt, refresh } = useFreshReports(active);

  return {
    reports: store,
    updatedAt: useMemo(() => (ranAt ? t('phone.home.updated', { time: formatDateTime(ranAt) }) : null), [ranAt, t, formatDateTime]),
    refreshLabel: t('phone.home.refresh'),
    refresh,
  };
};
