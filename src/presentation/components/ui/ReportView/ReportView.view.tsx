import React from 'react';
import { RiCloseLine, RiPlayLine } from 'react-icons/ri';
import { S } from './ReportView.styles';
import { useReportViewViewModel } from './ReportView.viewmodel';
import { Button } from '../Button';
import { FieldFilterInput } from '../FieldFilterInput';
import { InfoBanner } from '../InfoBanner';
import { Input } from '../Input';
import { ReportChart } from '../ReportChart';
import { ReportMatrix } from '../ReportMatrix';
import { ReportTable } from '../ReportTable';
import { PeriodPicker } from '../PeriodPicker';
import { ReportDrill } from '../ReportDrill';
import { ReportSubscribe } from '../ReportSubscribe';
import { ErrorBoundary } from '../../layout/ErrorBoundary';
import { ReportFrameContext } from '../../../shared/report/reportFrame';
import type { WidgetReportAnswers, WidgetReportView } from '../../../../domain/schema/ui/widgetSpec';

export interface ReportViewProps extends WidgetReportAnswers {
  /** A CHAVE do relatório no catálogo do escritório. */
  reportKey: string;
  /** A aba que o hospeda, quando há uma — é ela que passa a se chamar como o relatório. */
  tabKey?: string;
  /** `chart`/`table`: só aquela parte, sem cabeçalho nem filtros — o relatório como peça de um painel. */
  view?: WidgetReportView;
  /**
   * A view da extensão que desenha o CORPO no lugar da barra de filtros, do gráfico e da tabela
   * (`reports[].view`). Só a aba do relatório a passa: um painel que mostra o relatório, e a própria
   * view quando compõe `ReportView` do seu relatório, continuam com o corpo declarado.
   */
  body?: React.ComponentType<{ tabKey: string }>;
}

/**
 * O relatório, do começo ao fim: cabeçalho, avisos e a dobra que ele declara.
 *
 * A escolha da dobra é a única decisão de renderização aqui, e ela é fechada de propósito: dobra que
 * este kernel não conhece já foi degradada para `tabular` na validação, com aviso — então aqui não
 * existe caso "desconhecido" a tratar.
 */
export const ReportView: React.FC<ReportViewProps> = ({ reportKey, tabKey, view = 'full', prompts, bind, body: Body }) => {
  const vm = useReportViewViewModel(reportKey, tabKey, { prompts, bind }, view, Body !== undefined);

  if (!vm.report || !vm.spec) return <InfoBanner message={reportKey} variant="warning" />;

  return (
    <S.Wrapper data-print-root>
      {vm.showChrome && (
        <S.Header>
          <div>
            {vm.showTitle && <S.Title>{vm.title}</S.Title>}
            {vm.description && <S.Description>{vm.description}</S.Description>}
            {vm.narrowed && <S.Scope>{vm.narrowed}</S.Scope>}
          </div>
          <S.Actions data-print-hide>
            {vm.meta && <S.Meta>{vm.meta}</S.Meta>}
            {vm.offersCsv && (
              <Button variant="secondary" size="sm" onClick={vm.exportCsv} disabled={!vm.canExport}>
                {vm.exportLabel}
              </Button>
            )}
            {vm.offersXlsx && (
              <Button variant="secondary" size="sm" onClick={vm.exportXlsx} disabled={!vm.canExport}>
                {vm.exportXlsxLabel}
              </Button>
            )}
            {vm.offersPrint && (
              <Button variant="secondary" size="sm" onClick={vm.print} disabled={!vm.canExport}>
                {vm.printLabel}
              </Button>
            )}
            {vm.canSubscribe && (
              <Button variant="secondary" size="sm" onClick={vm.openSubscribe}>
                {vm.subscribeLabel}
              </Button>
            )}
          </S.Actions>
        </S.Header>
      )}

      {!vm.customBody && vm.showChrome && vm.prompts.length > 0 && (
        <S.Prompts
          data-print-hide
          onSubmit={(event) => { event.preventDefault(); void vm.run(); }}
        >
          {vm.prompts.map((prompt) => (
            <S.PromptField key={prompt.key}>
              {prompt.label}
              {/* O valor é pedido no FORMATO DO CAMPO — o mesmo controle do formulário do registro.
                  Um texto livre aqui pedia a quem lê o relatório o id do registro que ele queria
                  ver, e o formato exato da data. */}
              {prompt.isPeriod ? (
                <PeriodPicker
                  options={prompt.periodOptions}
                  value={prompt.periodValue}
                  onChange={(value) => vm.setPromptPeriod(prompt.key, value)}
                />
              ) : prompt.field ? (
                <FieldFilterInput
                  field={prompt.field}
                  value={prompt.value}
                  onChange={(value) => vm.setPromptValue(prompt.key, value)}
                />
              ) : (
                <Input
                  value={typeof prompt.value === 'string' ? prompt.value : ''}
                  onChange={(event) => vm.setPromptValue(prompt.key, event.target.value)}
                />
              )}
            </S.PromptField>
          ))}
          <S.PromptActions $phone={vm.onPhone}>
            <S.PromptBtn type="submit" $phone={vm.onPhone} title={vm.runLabel} disabled={vm.isLoading || !vm.canRun}>
              <RiPlayLine size={15} />
              {vm.onPhone && vm.runLabel}
            </S.PromptBtn>
            {vm.hasPromptValues && (
              <S.PromptBtn type="button" $phone={vm.onPhone} title={vm.clearLabel} onClick={vm.clearPrompts}>
                <RiCloseLine size={15} />
                {vm.onPhone && vm.clearLabel}
              </S.PromptBtn>
            )}
          </S.PromptActions>
        </S.Prompts>
      )}

      {!vm.showChrome && vm.narrowed && <S.Scope>{vm.narrowed}</S.Scope>}
      {vm.bodyFailed && <InfoBanner message={vm.bodyFailed} variant="warning" />}
      {vm.error && <InfoBanner message={vm.error} variant="warning" />}
      {vm.partial && <InfoBanner message={vm.partial} variant="warning" />}
      {vm.series && <InfoBanner message={vm.series} variant="info" />}
      {vm.seriesPartial && <InfoBanner message={vm.seriesPartial} variant="warning" />}
      {vm.warnings.map((warning) => (
        <InfoBanner key={warning} message={warning} variant="info" />
      ))}

      {vm.customBody && Body && vm.frame ? (
        <ErrorBoundary fallback={null} onError={vm.onBodyError}>
          <ReportFrameContext.Provider value={vm.frame}>
            <Body tabKey={tabKey ?? ''} />
          </ReportFrameContext.Provider>
        </ErrorBoundary>
      ) : (
        <>
          {vm.isLoading && !vm.result && <S.Loading />}

          {vm.result && vm.showChart && <ReportChart spec={vm.spec} result={vm.result} />}

          {vm.result && vm.showTable && (vm.spec.shape.kind === 'matrix'
            ? <ReportMatrix spec={vm.spec} result={vm.result} onDrill={vm.drill} />
            : <ReportTable spec={vm.spec} result={vm.result} onDrill={vm.drill} />)}
        </>
      )}

      {vm.drillOpen && (
        <ReportDrill
          spec={vm.spec}
          target={vm.drillTarget}
          title={vm.drillTitle}
          records={vm.drillRecords}
          matched={vm.drillMatched}
          isLoading={vm.drillLoading}
          onOpenRecord={vm.openDrillRecord}
          onClose={vm.closeDrill}
        />
      )}
      {vm.subscribeOpen && vm.report && (
        <ReportSubscribe report={vm.report} prompts={vm.subscribePrompts} onClose={vm.closeSubscribe} />
      )}
    </S.Wrapper>
  );
};
