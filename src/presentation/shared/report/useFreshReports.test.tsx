// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportDefinition } from '../../../domain/entities/Report';
import { MOBILE_HOME_FRESH_MINUTES } from '../../../domain/schema/ui/uiExtensionPoints';
import { storeEvents, StoreEvents } from '../../../infrastructure/events/StoreEventEmitter';
import { keepUnchangedReports, useFreshReports } from './useFreshReports';

const report = (id: string, title = id) => ({ id, key: id, title }) as unknown as ReportDefinition;
const runReport = vi.fn(async () => ({ result: null, error: null }));
const state = vi.hoisted(() => ({ source: null as unknown }));
vi.mock('../../../stores/useReportDefinitions', () => ({ useReportDefinitions: () => state.source }));
const deliver = (reports: ReportDefinition[]) => { state.source = { reports, runReport }; };

const STALE_MS = (MOBILE_HOME_FRESH_MINUTES + 1) * 60_000;
const returnToApp = () => act(() => { document.dispatchEvent(new Event('visibilitychange')); });
const mount = () => renderHook(({ visible }: { visible: boolean }) => useFreshReports(visible), { initialProps: { visible: true } });

describe('relatórios de uma superfície que fica montada (#163)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-17T12:00:00Z') });
    runReport.mockClear();
    deliver([report('a'), report('b')]);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('o catálogo relido sem mudança mantém o mesmo objeto — só o relatório alterado ganha outro', () => {
    const before = [report('a'), report('b')];
    expect(keepUnchangedReports(before, [report('a'), report('b')])).toBe(before);
    const changed = keepUnchangedReports(before, [report('a'), report('b', 'outro')]);
    expect(changed[0]).toBe(before[0]);
    expect(changed[1]).not.toBe(before[1]);
    expect(keepUnchangedReports(before, [report('a')])).toEqual([before[0]]);
  });

  it('voltar ao app não refaz a pergunta enquanto o número é recente; envelhecido, refaz', async () => {
    const { result, rerender } = mount();
    const first = result.current.store;
    await act(async () => { await first.runReport({ reportId: 'a' }); });
    deliver([report('a'), report('b')]);
    rerender({ visible: true });
    returnToApp();
    expect(result.current.store.runReport).toBe(first.runReport);
    expect(result.current.store.getReport('a')).toBe(first.getReport('a'));
    vi.advanceTimersByTime(STALE_MS);
    returnToApp();
    expect(result.current.store.runReport).not.toBe(first.runReport);
  });

  it('escondida atrás de um registro, espera: o registro alterado só é contado quando ela volta à vista', async () => {
    const { result, rerender } = mount();
    const first = result.current.store.runReport;
    await act(async () => { await first({ reportId: 'a' }); });
    rerender({ visible: false });
    act(() => storeEvents.emit(StoreEvents.RECORDS_UPDATED));
    expect(result.current.store.runReport).toBe(first);
    rerender({ visible: true });
    expect(result.current.store.runReport).not.toBe(first);
  });

  it('a mesma pergunta feita por dois indicadores ao mesmo tempo vai uma vez ao servidor', async () => {
    const { result } = mount();
    const { runReport: run } = result.current.store;
    await act(async () => { await Promise.all([run({ reportId: 'a' }), run({ reportId: 'a' }), run({ reportId: 'b' })]); });
    expect(runReport).toHaveBeenCalledTimes(2);
    await act(async () => { await run({ reportId: 'a' }); });
    expect(runReport).toHaveBeenCalledTimes(3);
  });

  it('sem relatório nenhum não há hora a mostrar, nem o que refazer; o detalhamento não conta', async () => {
    const { result } = mount();
    const first = result.current.store.runReport;
    await act(async () => { await first({ reportId: 'a', drill: { keys: [] } }); });
    act(() => storeEvents.emit(StoreEvents.RECORDS_UPDATED));
    expect(result.current.ranAt).toBeNull();
    expect(result.current.store.runReport).toBe(first);
    await act(async () => { await first({ reportId: 'a' }); });
    expect(result.current.ranAt).not.toBeNull();
    act(() => result.current.refresh());
    expect(result.current.store.runReport).not.toBe(first);
  });
});
