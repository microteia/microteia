// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportDefinition } from '../../../domain/entities/Report';
import { createSchemaContext } from '../../../domain/schema/pathResolver';
import { PERMISSION_REPORTS_MANAGE } from '../../../domain/schema/access';
import { WorkspaceDeviceContext } from '../../../stores/useWorkspaceDevice';
import type { WorkspaceDevice } from '../../../stores/useWorkspaceDevice';
import { useReportsViewModel } from './Reports.viewmodel';

const report = (key: string, table: string, extra: Partial<ReportDefinition> = {}): ReportDefinition => ({
  id: key,
  key,
  title: key,
  spec: { v: 1, dataset: { table, dimensions: [], measures: [] }, shape: { kind: 'tabular', columns: [] } },
  ...extra,
} as unknown as ReportDefinition);

const screen = (id: string) => ({
  id,
  titleSingular: id,
  titleFieldKey: 'nome',
  fields: [{ key: 'nome', label: 'Nome', type: 'text' as const, required: false, order: 0, origin: 'design' as const }],
});

const SCHEMA = createSchemaContext([screen('vendas'), screen('folha')]);
const state = vi.hoisted(() => ({ reports: [] as unknown[], granted: new Set<string>() }));

vi.mock('../../../stores/useReportDefinitions', () => ({
  useReportDefinitions: () => ({ reports: state.reports, isLoading: false, deleteReport: vi.fn(), shareReport: vi.fn() }),
}));
vi.mock('../../../stores/useAuthorization', () => ({
  useAuthorization: () => ({
    can: (permission: string) => state.granted.has(permission),
    canAll: (permissions: string[]) => permissions.every((permission) => state.granted.has(permission)),
  }),
}));
vi.mock('../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: vi.fn() }) }));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify: vi.fn() }) }));
vi.mock('../../shared/useSchemaContext', () => ({ useSchemaContext: () => SCHEMA }));
vi.mock('../../shared/i18n/useT', () => ({ useT: () => (key: string) => key, useLabel: () => (value: string) => value }));
vi.mock('../../shared/extensions/useExtensionName', () => ({ useExtensionName: () => (id?: string) => (id ? 'Extensão' : null) }));

const on = (device: WorkspaceDevice) => renderHook(() => useReportsViewModel(), {
  wrapper: ({ children }: { children: ReactNode }) => (
    <WorkspaceDeviceContext.Provider value={device}>{children}</WorkspaceDeviceContext.Provider>
  ),
}).result.current;

describe('lista de relatórios', () => {
  beforeEach(() => {
    state.reports = [report('das-vendas', 'vendas', { ownerPluginId: 'com.x' }), report('da-folha', 'folha'), report('desligado', 'vendas', { enabled: false })];
    state.granted = new Set(['vendas.read']);
  });

  it('mostra só o que a pessoa conseguiria executar', () => {
    expect(on('desktop').reports.map((item) => item.id)).toEqual(['das-vendas']);
  });

  it('no celular não há gesto de autoria, e quem poderia criar lê onde fazê-lo', () => {
    state.granted = new Set(['vendas.read', 'folha.read', PERMISSION_REPORTS_MANAGE]);

    const desktop = on('desktop');
    expect(desktop.reports.find((item) => item.id === 'da-folha')?.canEdit).toBe(true);
    expect(desktop.reports.find((item) => item.id === 'das-vendas')?.extension).toBe('Extensão');
    expect(desktop.fullVersionNotice).toBeNull();

    const phone = on('phone');
    expect(phone.reports.map((item) => [item.canEdit, item.canShare, item.extension])).toEqual([[false, false, null], [false, false, null]]);
    expect(phone.fullVersionNotice).toBe('list.phone-authoring');
  });

  it('a quem só lê, o celular não fala de criar relatório', () => {
    expect(on('phone').fullVersionNotice).toBeNull();
  });
});
