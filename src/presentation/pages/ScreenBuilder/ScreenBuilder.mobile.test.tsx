// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScreenDefinition } from '../../../domain/entities';
import { createSchemaContext } from '../../../domain/schema/pathResolver';

/** A aba "Celular": só grava quando foi tocada, e desligar é uma escolha que fica escrita. */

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
    catalog: { byId: new Map(), list: [], resourceLabels: new Map(), diagnostics: [] },
  }),
}));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify }) }));
vi.mock('../../../stores/useActions', () => ({ useActions: () => ({ actions: [] }) }));
vi.mock('../../../stores/useWorkflowStore', () => ({ useWorkflowStore: () => ({ workflows: [] }) }));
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
    { key: 'vencimento', label: 'Vencimento', type: 'date', required: false, order: 1, origin: 'design' },
    { key: 'situacao', label: 'Situação', type: 'select', required: false, order: 2, origin: 'design' },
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
  state.permissions = new Set(['screens.manage']);
  state.definitions = [screen({ id: 'mensagens' })];
});

describe('ScreenBuilder — aba "Celular"', () => {
  it('grava a tela ligada e a posição', async () => {
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateMobileForm({ enabled: true, order: '3' }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.mobile).toEqual({ enabled: true, order: 3 });
  });

  it('desligar grava `enabled: false`, para a atualização da extensão não ligar de novo', async () => {
    state.definitions = [screen({ id: 'mensagens', mobile: { enabled: true } })];
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    expect(result.current.screenForm.mobile).toMatchObject({ enabled: true, order: '', actions: null, cardCustom: false, detailCustom: false });
    act(() => result.current.updateMobileForm({ enabled: false }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.mobile).toEqual({ enabled: false });
  });

  it('mexer em outra coisa da aba não perde os desenhos', async () => {
    const mobile = { enabled: true, card: { body: [{ type: 'title' as const }] }, detail: { body: [{ type: 'field' as const, field: 'texto' }] } };
    state.definitions = [screen({ id: 'mensagens', mobile })];
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateMobileForm({ order: '2' }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.mobile).toEqual({ ...mobile, order: 2 });
  });

  it('com o desenho errado não salva: volta para a aba e diz o motivo', async () => {
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateMobileForm({ detailCustom: true, detailSource: '{ "body": [{ "type": "field", "field": "fantasma" }] }' }));
    expect(result.current.mobileDetailIssues.map((one) => one.messageParams.where)).toEqual(['mobile.detail.body[0].field']);
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(saveDefinition).not.toHaveBeenCalled();
    expect(result.current.screenModalTab).toBe('mobile');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('quem não tocou na aba não declara nada', async () => {
    const { result } = renderHook(() => useScreenBuilderViewModel());
    act(() => result.current.openEditScreen('mensagens'));
    act(() => result.current.updateScreenForm({ titleSingular: 'Recado' }));
    await act(async () => { await result.current.handleSaveScreen(); });
    expect(savedFor('mensagens')?.mobile).toBeUndefined();
  });
});
