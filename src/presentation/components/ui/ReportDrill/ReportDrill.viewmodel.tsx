import { useMemo } from 'react';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';
import { useReportCellText } from '../../../shared/report/useReportCellText';
import { useEnsureReportReferences } from '../../../shared/report/useEnsureReportReferences';
import { useReportSchema } from '../../../shared/report/useReportSchema';
import { fieldAtPath } from '../../../shared/report/reportFilterFields';
import { columnLabel, formatMeasureValue } from '../../../shared/report/reportFormatting';
import { getValueAtPath, parsePath } from '../../../../domain/schema/pathResolver';
import { reportDrillColumns } from '../../../../domain/schema/report/reportSpec';
import type { ReportDrillColumn, ReportSpec } from '../../../../domain/schema/report/reportSpec';
import type { ReportDrillTarget } from '../../../../domain/schema/report/aggregateRows';

const UNTITLED = '@core.records/record.untitled';

export interface ReportDrillViewModel {
  columns: { key: string; label: string; numeric: boolean }[];
  rows: { id: string; cells: string[] }[];
  /** "Mostrando 500 de 812" quando o teto cortou; `null` quando tudo coube. */
  truncated: string | null;
  emptyMessage: string;
  loadingMessage: string;
  onPhone: boolean;
}

/**
 * A célula do título passa pelo MESMO texto das dimensões — um título que é opção ou referência sai
 * pelo rótulo, não pela chave. Para isso a dimensão sobre o campo-título entra no spec que a célula lê;
 * ela só existe aqui, para a tela, e nunca chega ao servidor.
 */
const withTitleDimension = (spec: ReportSpec, columns: ReportDrillColumn[]): ReportSpec => {
  const title = columns.find((column) => column.kind === 'title');
  if (!title) return spec;
  return { ...spec, dataset: { ...spec.dataset, dimensions: [...(spec.dataset.dimensions ?? []), title.dimension] } };
};

/**
 * Os registros de um recorte, como a tela os lista.
 *
 * As colunas saem de `reportDrillColumns`: o título do registro à frente, e depois as declaradas em
 * `drillDown.columns` ou, sem elas, as outras dimensões e o campo de cada medida mostrada —, sem a
 * dimensão do recorte clicado. Todas já vêm no registro do detalhe: pedir outros campos aqui obrigaria
 * uma segunda leitura, com outra permissão a cobrar, para mostrar o que o relatório nunca afirmou.
 */
export const useReportDrillViewModel = (
  spec: ReportSpec,
  target: ReportDrillTarget | null,
  records: Record<string, unknown>[],
  matched: number,
): ReportDrillViewModel => {
  const label = useLabel();
  const t = useT('core.reports');
  const formatters = useLocaleFormat();
  const { ctx, table } = useReportSchema(spec);
  const titleFieldKey = ctx.screens.get(table)?.titleFieldKey ?? '';

  const columns = useMemo(
    () => reportDrillColumns(spec, target ? [...target.keys, ...(target.column ?? [])] : [], titleFieldKey),
    [spec, target, titleFieldKey],
  );
  const cellSpec = useMemo(() => withTitleDimension(spec, columns), [spec, columns]);
  const cellText = useReportCellText(cellSpec);
  useEnsureReportReferences(cellSpec, null, records);

  const onPhone = useWorkspaceDevice() === 'phone';

  return useMemo(() => {
    // A coluna de MEDIDA leva o nome do CAMPO, não o da medida: a linha mostra o valor de um
    // registro, e "Total" sobre ele afirmaria uma soma que não está ali.
    const headerOf = (column: ReportDrillColumn): string => {
      if (column.kind === 'dimension') return columnLabel(column.dimension.label, column.key, label);
      if (column.kind === 'title') {
        return columnLabel(fieldAtPath(ctx, table, column.dimension.path)?.label, column.dimension.path, label);
      }
      return columnLabel(fieldAtPath(ctx, table, column.path)?.label ?? column.measure.label, column.path, label);
    };

    // O registro sem título diz "Sem título", como a listagem, a busca e a aba — nunca uma célula vazia
    // na única coluna que diz qual registro é.
    const textOf = (record: Record<string, unknown>, column: ReportDrillColumn): string => {
      if (column.kind === 'title') return cellText(record, column.dimension) || label(UNTITLED);
      if (column.kind === 'dimension') return cellText(record, column.dimension);
      const value = getValueAtPath(record, parsePath(column.path));
      if (value === null || value === undefined) return '';
      return typeof value === 'number' ? formatMeasureValue(value, column.measure.format, formatters) : String(value);
    };

    return {
      columns: columns.map((column) => ({ key: column.key, label: headerOf(column), numeric: column.kind === 'measure' })),
      rows: records.map((record, index) => ({
        id: typeof record.id === 'string' ? record.id : String(index),
        cells: columns.map((column) => textOf(record, column)),
      })),
      truncated: matched > records.length
        ? t('drill.truncated', {
            shown: formatters.formatNumber(records.length, { maximumFractionDigits: 0 }),
            total: formatters.formatNumber(matched, { maximumFractionDigits: 0 }),
          })
        : null,
      emptyMessage: t('drill.empty'),
      loadingMessage: t('drill.loading'),
      onPhone,
    };
  }, [columns, records, matched, label, t, formatters, cellText, ctx, table, onPhone]);
};
