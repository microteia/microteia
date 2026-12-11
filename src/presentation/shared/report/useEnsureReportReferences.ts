import { useMemo } from 'react';
import { useEnsureReferencedRecords } from '../useEnsureReferencedRecords';
import { useReportSchema } from './useReportSchema';
import { reportReferenceNeeds } from './reportReferenceNeeds';
import type { ReportResult } from '../../../domain/schema/report/reportResult';
import type { ReportSpec } from '../../../domain/schema/report/reportSpec';

const NO_RECORDS: readonly Record<string, unknown>[] = [];

/**
 * Traz os registros que o resultado APONTA, para que o grupo e a coluna de uma referência digam o título
 * (#136). A leitura é a do próprio leitor, pelas regras dele: o título de um apontado que ele não vê não chega.
 */
export const useEnsureReportReferences = (
  spec: ReportSpec | null | undefined,
  result: ReportResult | null,
  records: readonly Record<string, unknown>[] = NO_RECORDS,
): void => {
  const { ctx, table } = useReportSchema(spec);
  const needs = useMemo(
    () => (spec ? reportReferenceNeeds(spec, ctx, table, result, records) : { fields: [], record: {} }),
    [spec, ctx, table, result, records],
  );
  const pointing = useMemo(() => [needs.record], [needs]);
  useEnsureReferencedRecords(pointing, needs.fields);
};
