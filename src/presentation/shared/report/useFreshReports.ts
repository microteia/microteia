import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReportDefinitions } from '../../../stores/useReportDefinitions';
import type { ReportDefinitionStoreState } from '../../../stores/useReportDefinitions';
import type { ReportDefinition } from '../../../domain/entities/Report';
import { MOBILE_HOME_FRESH_MINUTES } from '../../../domain/schema/ui/uiExtensionPoints';
import { storeEvents, StoreEvents } from '../../../infrastructure/events/StoreEventEmitter';

const FRESH_MS = MOBILE_HOME_FRESH_MINUTES * 60_000;

/** Os relatórios como chegaram, mantendo o OBJETO dos que não mudaram — é a identidade que faz a view rodar de novo. */
export const keepUnchangedReports = (previous: ReportDefinition[], next: ReportDefinition[]): ReportDefinition[] => {
  const known = new Map(previous.map((report) => [report.id, report]));
  const merged = next.map((report) => {
    const before = known.get(report.id);
    return before && JSON.stringify(before) === JSON.stringify(report) ? before : report;
  });
  return merged.length === previous.length && merged.every((report, index) => report === previous[index]) ? previous : merged;
};

export interface FreshReports {
  /** O store dos relatórios para quem está dentro da superfície (`ReportDefinitionContext`). */
  store: ReportDefinitionStoreState;
  /** Quando o último relatório dali rodou. `null` = nenhum widget dali usa relatório. */
  ranAt: Date | null;
  refresh: () => void;
}

/**
 * Os relatórios de uma superfície que fica MONTADA e se olha muitas vezes por dia (#163). Cada execução relê no
 * servidor as coleções do relatório, e voltar ao app relê o catálogo, o que faria todo relatório montado rodar
 * de novo — inclusive atrás de um registro aberto. Aqui ele só roda com a superfície à vista, e só quando o
 * que mostra envelheceu (`MOBILE_HOME_FRESH_MINUTES`) ou um registro mudou por este aparelho.
 *
 * Roda de novo quem já roda quando `runReport` muda de identidade: é assim que a troca de container funciona, e
 * por isso o `ReportView`, o indicador e o `useReport` de uma extensão não sabem desta regra.
 */
export const useFreshReports = (visible: boolean): FreshReports => {
  const source = useReportDefinitions();
  const { reports: latest, runReport } = source;
  const [reports, setReports] = useState(latest);
  const [generation, setGeneration] = useState(0);
  const [ranAt, setRanAt] = useState<Date | null>(null);
  const startedRef = useRef<number | null>(null);
  const changedRef = useRef(false);
  const visibleRef = useRef(visible);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preserva a identidade do relatório que não mudou
    setReports((previous) => keepUnchangedReports(previous, latest));
  }, [latest]);

  const refresh = useCallback(() => {
    changedRef.current = false;
    startedRef.current = Date.now();
    setGeneration((current) => current + 1);
  }, []);

  const refreshIfStale = useCallback(() => {
    if (!visibleRef.current || document.hidden || startedRef.current === null) return;
    if (changedRef.current || Date.now() - startedRef.current > FRESH_MS) refresh();
  }, [refresh]);

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) refreshIfStale();
  }, [visible, refreshIfStale]);

  useEffect(() => {
    document.addEventListener('visibilitychange', refreshIfStale);
    const off = storeEvents.on(StoreEvents.RECORDS_UPDATED, () => {
      changedRef.current = true;
      refreshIfStale();
    });
    return () => {
      document.removeEventListener('visibilitychange', refreshIfStale);
      off();
    };
  }, [refreshIfStale]);

  const runner = useMemo(() => {
    // A mesma pergunta AINDA em andamento é uma só: dois indicadores do mesmo relatório leriam tudo em dobro.
    const underway = new Map<string, ReturnType<typeof runReport>>();
    return {
      generation,
      runReport: async (input: Parameters<typeof runReport>[0]) => {
        // O detalhamento de um número não o rejuvenesce.
        if (input.drill) return runReport(input);
        startedRef.current = Date.now();
        const question = JSON.stringify(input);
        const asked = underway.get(question) ?? runReport(input).finally(() => underway.delete(question));
        underway.set(question, asked);
        const outcome = await asked;
        setRanAt(new Date());
        return outcome;
      },
    };
  }, [generation, runReport]);

  const store = useMemo<ReportDefinitionStoreState>(() => ({
    ...source,
    reports,
    // A mesma ordem do store: os do escritório vêm antes dos pessoais, e vencem a chave repetida.
    getReport: (key) => reports.find((report) => report.key === key || report.id === key),
    runReport: runner.runReport,
  }), [source, reports, runner]);

  return { store, ranAt, refresh };
};
