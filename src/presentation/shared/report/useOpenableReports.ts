import { useMemo } from 'react';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useReportDefinitions } from '../../../stores/useReportDefinitions';
import { useSchemaContext } from '../useSchemaContext';
import { snapshotSourceSpec } from '../../../domain/schema/report/reportSnapshot';
import { reportOpenPermissions } from '../../../domain/schema/report/reportDoor';
import type { ReportDefinition } from '../../../domain/entities/Report';

/**
 * Os relatórios que esta pessoa consegue executar, pela MESMA pergunta que o servidor faz: a leitura de cada
 * coleção que o relatório toca, inclusive as alcançadas por referência. Mostrar um relatório que a callable vai
 * recusar seria oferecer uma porta fechada — e a lista e o menu do celular não podem discordar sobre isso.
 */
export const useOpenableReports = (): ReportDefinition[] => {
  const { reports } = useReportDefinitions();
  const { canAll } = useAuthorization();
  const schema = useSchemaContext();

  return useMemo(
    () => reports.filter((report) => {
      if (report.enabled === false) return false;
      const permissions = reportOpenPermissions(report, schema, snapshotSourceSpec(report.spec, reports));
      return permissions !== null && canAll(permissions);
    }),
    [reports, canAll, schema],
  );
};
