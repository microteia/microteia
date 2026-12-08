// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/index.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/index.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

export {
  DEFAULT_REPORT_DATASET_KIND,
  REPORT_CHART_KINDS,
  REPORT_DATASET_KINDS,
  REPORT_GRANULARITIES,
  REPORT_HIGHLIGHT_OPS,
  REPORT_HIGHLIGHT_TONES,
  REPORT_OTHERS_KEY,
  REPORT_SHAPE_KINDS,
  REPORT_SPEC_VERSION,
  buildReportQuery,
  isAggregateMeasure,
  isComputedDimension,
  reportDrillEnabled,
  reportGranularityOf,
  reportPaths,
  reportRequiredPermissions,
  reportSourceCollections,
} from './reportSpec';
export type {
  ReportAccess,
  ReportAggregateMeasure,
  ReportBucket,
  ReportChart,
  ReportChartKind,
  ReportComputedMeasure,
  ReportDataset,
  ReportDatasetKind,
  ReportDimension,
  ReportDrillDown,
  ReportDrillOrder,
  ReportFieldPresentation,
  ReportGranularity,
  ReportGroupLevel,
  ReportHighlight,
  ReportHighlightOp,
  ReportHighlightTone,
  ReportMatrixShape,
  ReportMeasure,
  ReportMeasurePredicate,
  ReportPresentation,
  ReportPrompt,
  ReportPromptBound,
  ReportPromptOperand,
  ReportSchedule,
  ReportShape,
  ReportShapeKind,
  ReportDimensionTree,
  ReportSpec,
  ReportSummaryShape,
  ReportTabularShape,
  ReportValueFormat,
} from './reportSpec';

export { REPORT_CAPABILITIES, deriveReportRequires, unsupportedReportCapabilities } from './reportCapabilities';

export { bucketDateValue, reportBucketOf } from './reportBuckets';

export {
  REPORT_DIMENSION_SLOT,
  computedDimensionValue,
  materializeReportDimensions,
  reportDimensionValue,
} from './reportComputedDimension';

export {
  REPORT_PERIODS,
  REPORT_PROMPT_PERIOD_CONTROL,
  isReportPeriod,
  previousReportPeriod,
  reportPeriodRange,
} from './reportPeriod';
export type { ReportDayRange, ReportPeriod } from './reportPeriod';

export { reportHighlightTone } from './reportHighlight';

export {
  RUN_REPORT_MAX_ROWS,
  RUN_REPORT_STEP_ID,
  WORKFLOW_RUN_REPORT_SINCE_KERNEL,
  reportPromptParameters,
  reportTabLink,
  runReportStepOutputs,
} from './reportStep';
export type { RunReportStepOutputs } from './reportStep';

export {
  computedMeasureCycles,
  computedMeasureReferences,
  evaluateComputedMeasure,
  isComputedMeasure,
} from './reportComputedMeasure';

export { isSingleSeriesChartKind, reportChartSplit, reportRowLevels } from './reportChartSplit';
export type { ReportChartSplit } from './reportChartSplit';

export { reportCsvFileName, reportFileName, reportResultToCsv } from './reportCsv';
export { reportResultToXlsx, XLSX_MIME_TYPE } from './reportXlsx';
export type { ReportCsvTable } from './reportCsv';

export type { ReportGroupKey, ReportResult, ReportRow, ReportTotals } from './reportResult';

export {
  DEFAULT_REPORT_AGGREGATE_LIMITS,
  aggregateReportRows,
  drillReportRows,
  reportCellKey,
} from './aggregateRows';
export type {
  AggregateReportInput,
  ReportAggregateLimits,
  ReportDrillInput,
  ReportDrillResult,
  ReportDrillTarget,
} from './aggregateRows';

export { filterReportRows, reportRowScope } from './reportRowFilter';
export type { ReportRowFilterInput, ReportRowFilterOutcome } from './reportRowFilter';

export { hasBlockingReportIssue, validateReportSpec, validateReportSpecShape } from './validateReportSpec';
export type { ReportSpecIssue, ReportValidationContext } from './validateReportSpec';

export {
  REPORT_API_VERSION,
  REPORT_DEFINITION_POINT,
  REPORT_EXTENSION_POINTS,
  reportContribution,
  reportOf,
} from './reportExtensionPoints';
export type { ReportContributionMetadata } from './reportExtensionPoints';

export type { ReportDoorSource, ReportVouch } from './reportDoor';
export {
  isReportDoor,
  isRestrictedReport,
  reportOpenPermissions,
  reportVouchHolds,
  reportVouchOf,
  reportVouchPermissions,
  restrictedReportSources,
} from './reportDoor';
