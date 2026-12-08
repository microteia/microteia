// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScreenDefinition } from '../../../domain/entities';
import { createSchemaContext } from '../../../domain/schema/pathResolver';

/**
 * A trava por estado no Form Design (#124). Como a janela de edição: o valor só vai quando a aba foi
 * tocada — a regra compara o VALOR e cobraria `screens.record-lock` de quem só mexeu no título —, e numa
 * tela com `dataCollection` vai também ao documento da coleção, o que a regra lê.
 */

const saveDefinition = vi.fn(async (screenKey: string, input: Record<string, unknown>) => {
  void screenKey;
  void input;
  return {} as ScreenDefinition;
});
const notify = vi.fn();
const state = { definitions: [] as ScreenDefinition[], permissions: new Set<string>() };

vi.mock('styled-components', () => ({
  useTheme: () => ({ tagColors: [{ label: 'Azul', value: '#1e88e5' }] }),
}));
vi.mock('../../../stores/useAuthorization', () => ({
  useAuthorization: () => ({
    can: (permission: string) => state.permissions.has(permission),
    canAny: () => true,
    canAll: () => true,
    catalog: {
      byId: new Map(),
      list: [
        { id: 'mensagens.read-all', name: 'View all', requires: [], resource: 'mensagens', action: 'read-all', source: '', derived: true },
        { id: 'mensagens.supervise', name: 'Supervise', requires: [], resource: 'mensagens', action: 'supervise', source: 'x', derived: false },
      ],
      resourceLabels: new Map(),
      diagnostics: [],
    },
  }),
}));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify }) }));
vi.mock('../../../stores/useActions', () => ({ useActions: () => ({ actions: [] }) }));
vi.mock('../../../stores/useWorkflowStore', () => ({
  useWorkflowStore: () => ({
    workflows: [
      { id: 'wf-escritorio', name: 'Reabrir à mão' },
      { id: 'instalada-42', name: 'Estornar', ownerPluginId: 'com.acme', sourceId: 'wf-reverse' },
    ],
  }),
}));
vi.mock('../../../stores/useInstalledExtensions', () => ({ useInstalledExtensions: () => ({ installed: [] }) }));
vi.mock('../../../stores/useLookups', () => ({
  useLookups: () => ({ availableLookups: [], declareLookup: vi.fn(), getOptions: () => [] }),
}));
vi.mock('../../../stores/useTags', () => ({
  useTags: () => ({ availableTagLists: [], declareTagList: vi.fn() }),
}));
vi.mock('../../shared/useSchemaContext', () => ({
  useSchemaContext: () => createSchemaContext(
    state.definitions.map((one) => ({ ...one, collection: one.dataCollection ?? undefined })),
  ),
}));
vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => ({ externalLookupServices: [] }) }));
vi.mock('../../../stores/useKernel', () => ({
  useContributions: () => [],
  useKernel: () => ({ host: { implementations: { resolve: () => undefined } } }),
}));
vi.mock('../../../stores/useScreenDefinitions', () => ({
  useScreenDefinitions: () => ({
    definitions: state.definitions,
    dynamicScreens: [],
    isLoading: false,
    saveDefinition,
    deleteDefinition: vi.fn(),
  }),
  fieldOptionsKey: (screenKey: string, fieldKey: string) => `${screenKey}:${fieldKey}`,
}));

const { useScreenBuilderViewModel } = await import('./ScreenBuilder.viewmodel');

const screen = (over: Partial<ScreenDefinition> & Pick<ScreenDefinition, 'id'>): ScreenDefinition => ({
  tenantId: 't1',
  origin: 'design',
  titleSingular: 'Mensagem',
  titlePlural: 'Mensagens',
  icon: 'message',
  titleFieldKey: 'texto',
  fields: [
    { key: 'texto', label: 'Texto', type: 'text', required: true, order: 0, origin: 'design' },
    { key: 'status', label: 'Status', type: 'select', required: false, order: 1, origin: 'design', options: [{ key: 'draft', label: 'Rascunho' }, { key: 'posted', label: 'Lançada' }] },
    { key: 'valor', label: 'Valor', type: 'number', required: false, order: 2, origin: 'design' },
    { key: 'nota', label: 'Nota', type: 'textarea', required: false, order: 3, origin: 'design' },
  ],
  hasNotes: false,
  hasDocuments: false,
  hasTags: false,
  listActions: [],
  viewActionIds: [],
  cardActionIds: [],
  sidebarOrder: 10,
  enabled: true,
  createdAt: new Date(),
  createdBy: 'u1',
  updatedAt: new Date(),
  ...over,
});

const savedFor = (screenKey: string) =>
  saveDefinition.mock.calls.filter(([key]) => key === screenKey).at(-1)?.[1];

beforeEach(() => {
  saveDefinition.mockClear();
  notify.mockClear();
  state.permissions = new Set(['screens.manage', 'screens.record-lock']);
  state.definitions = [screen({ id: 'mensagens' })];
});

describe('ScreenBuilder — trava por estado', () => {
  it('a aba só aparece para quem tem `screens.record-lock`, como a regra', () => {
    const { result, rerender } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    expect(result.current.screenModalTabs.map((tab) => tab.key)).toContain('recordLock');

    state.permissions = new Set(['screens.manage']);
    rerender();
    expect(result.current.screenModalTabs.map((tab) => tab.key)).not.toContain('recordLock');
  });

  it('oferece os campos que guardam estado, as opções da lista, e a automação de extensão pelo endereço', () => {
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateRecordLockForm({ enabled: true, field: 'status' }));
    const panel = result.current.recordLockPanel;
    expect(panel.stateFieldOptions.map((option) => option.value)).toEqual(['texto', 'status', 'valor']);
    expect(panel.valueOptions.map((option) => option.value)).toEqual(['draft', 'posted']);
    expect(panel.writableFieldOptions.map((option) => option.value)).toEqual(['texto', 'valor', 'nota']);
    expect(panel.workflowOptions.map((option) => option.value)).toEqual(['wf-escritorio', 'com.acme/wf-reverse']);
  });

  it('ligada, grava a declaração — e o número como número', async () => {
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateRecordLockForm({
      enabled: true, field: 'status', values: ['posted'], writableFields: ['nota'], locksDelete: true,
      unlockedBy: ['com.acme/wf-reverse'], restrictsEntry: true, enteredBy: ['wf-escritorio'],
    }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.lock).toEqual({
      field: 'status', in: ['posted'], fields: ['nota'], delete: true, unlockedBy: ['com.acme/wf-reverse'], enteredBy: ['wf-escritorio'],
    });

    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateRecordLockForm({ enabled: true, field: 'valor', values: ['1'] }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.lock).toEqual({ field: 'valor', in: [1] });
  });

  it('sem estado, não grava e aponta a aba', async () => {
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateRecordLockForm({ enabled: true, field: 'status' }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(saveDefinition).not.toHaveBeenCalled();
    expect(result.current.screenModalTab).toBe('recordLock');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('desligada, grava `null`; sem tocar a aba, reenvia a trava como estava — a regra compara o valor', async () => {
    state.definitions = [screen({ id: 'mensagens', lock: { field: 'status', in: ['posted'] } })];
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateScreenForm({ titleSingular: 'Outra' }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.lock).toEqual({ field: 'status', in: ['posted'] });

    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateRecordLockForm({ enabled: false }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.lock).toBeNull();
  });

  it('numa tela sobre outra coleção, a trava vai também ao documento da coleção', async () => {
    state.definitions = [
      screen({ id: 'faturasVisao', dataCollection: 'mensagens' }),
      screen({ id: 'mensagens' }),
    ];
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('faturasVisao'));
    act(() => result.current.updateRecordLockForm({ enabled: true, field: 'status', values: ['posted'] }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.lock).toEqual({ field: 'status', in: ['posted'] });
  });

  describe('seguir a trava do pai (`fromParent`)', () => {
    beforeEach(() => {
      state.definitions = [
        screen({ id: 'faturas', lock: { field: 'status', in: ['posted'] } }),
        screen({ id: 'linhas', titleSingular: 'Linha', parentEntity: 'faturas', parentFieldKey: 'texto' }),
        screen({ id: 'cadastros', titleSingular: 'Cadastro' }),
        screen({ id: 'anotacoes', parentEntity: 'cadastros', parentFieldKey: 'texto' }),
      ];
    });

    it('só a tela filha oferece seguir o pai', () => {
      const { result } = renderHook(() => useScreenBuilderViewModel());
      act(() => result.current.openEditScreen('linhas'));
      expect(result.current.recordLockPanel.hasParent).toBe(true);
      act(() => result.current.openEditScreen('faturas'));
      expect(result.current.recordLockPanel.hasParent).toBe(false);
    });

    it('grava só `fromParent`, `fields` e `message` — campo e estados não se pedem', async () => {
      const { result } = renderHook(() => useScreenBuilderViewModel());
      act(() => result.current.openEditScreen('linhas'));
      act(() => result.current.updateRecordLockForm({ enabled: true, fromParent: true, writableFields: ['nota'] }));
      expect(result.current.recordLockPanel.issue).toBeNull();
      expect(result.current.recordLockPanel.parentNotice).toBeNull();
      await act(async () => { await result.current.handleSaveScreen(); });
      expect(savedFor('linhas')?.lock).toEqual({ fromParent: true, fields: ['nota'] });
    });

    it('avisa quando o pai não trava por estado — seguir não travaria nada', () => {
      const { result } = renderHook(() => useScreenBuilderViewModel());
      act(() => result.current.openEditScreen('anotacoes'));
      act(() => result.current.updateRecordLockForm({ enabled: true, fromParent: true }));
      expect(result.current.recordLockPanel.parentNotice).toEqual(expect.any(String));
    });

    it('a declaração gravada numa tela que perdeu o pai não grava de novo', async () => {
      state.definitions = [screen({ id: 'soltas', lock: { fromParent: true } })];
      const { result } = renderHook(() => useScreenBuilderViewModel());
      act(() => result.current.openEditScreen('soltas'));
      act(() => result.current.updateRecordLockForm({ message: 'x' }));
      await act(async () => { await result.current.handleSaveScreen(); });
      expect(saveDefinition).not.toHaveBeenCalled();
      expect(result.current.screenModalTab).toBe('recordLock');
    });
  });
});
