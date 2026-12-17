import type { ReportDefinitionStoreState } from '../../../../../stores/useReportDefinitions';
import { useFreshReports } from '../../../../shared/report/useFreshReports';

export interface MobilePageViewModel {
  /** Os relatórios desta página, que só rodam com ela à vista e o número envelhecido (`useFreshReports`). */
  reports: ReportDefinitionStoreState;
}

export const useMobilePageViewModel = (active: boolean): MobilePageViewModel => ({
  reports: useFreshReports(active).store,
});
