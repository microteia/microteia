// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScreenDefinition } from '../../../../domain/entities';
import { WorkspaceDeviceContext } from '../../../../stores/useWorkspaceDevice';
import type { RecordListViewModel } from '../../../shared/entityScreen/useRecordListViewModel';
import { useListSurfaceViewModel } from './RecordListSurface.viewmodel';

const source = {
  canCreate: true,
  recordImport: {},
  getCardActions: vi.fn(() => [{ key: 'delete' }]),
} as unknown as RecordListViewModel;

const definitionWith = (over: Partial<ScreenDefinition>): ScreenDefinition => over as ScreenDefinition;

const onPhone = ({ children }: { children: ReactNode }) => (
  <WorkspaceDeviceContext.Provider value="phone">{children}</WorkspaceDeviceContext.Provider>
);

describe('useListSurfaceViewModel', () => {
  it('no computador, a lista é a de sempre', () => {
    const { result } = renderHook(() => useListSurfaceViewModel(source, definitionWith({})));
    expect(result.current.vm).toBe(source);
  });

  it('no celular, não cria, não importa e não age pelo cartão', () => {
    const { vm } = renderHook(() => useListSurfaceViewModel(source, definitionWith({})), { wrapper: onPhone }).result.current;
    expect(vm.canCreate).toBe(false);
    expect(vm.recordImport).toBeNull();
    expect(vm.getCardActions({} as never)).toEqual([]);
  });

  it('no celular, cria só na tela que declarou `mobile.create`, e só quem já podia criar (#165)', () => {
    const phoneVm = (vm: RecordListViewModel, definition: ScreenDefinition) =>
      renderHook(() => useListSurfaceViewModel(vm, definition), { wrapper: onPhone }).result.current.vm;
    expect(phoneVm(source, definitionWith({ mobile: { enabled: true, create: true } })).canCreate).toBe(true);
    expect(phoneVm(source, definitionWith({ mobile: { enabled: true, create: { fields: ['a'] } } })).canCreate).toBe(true);
    expect(phoneVm(source, definitionWith({ mobile: { enabled: true, create: false } })).canCreate).toBe(false);
    expect(phoneVm({ ...source, canCreate: false }, definitionWith({ mobile: { enabled: true, create: true } })).canCreate).toBe(false);
  });

  it('a prop de quem usa a superfície restringe o "Novo", e no celular não o liga sozinha', () => {
    const shown = (prop: boolean | undefined, definition: ScreenDefinition, phone: boolean) =>
      renderHook(() => useListSurfaceViewModel(source, definition, prop), phone ? { wrapper: onPhone } : {}).result.current.canCreate;
    const comCriar = definitionWith({ mobile: { enabled: true, create: true } });
    expect(shown(undefined, comCriar, true)).toBe(true);
    expect(shown(false, comCriar, true)).toBe(false);
    expect(shown(true, definitionWith({}), true)).toBe(false);
    expect(shown(false, definitionWith({}), false)).toBe(false);
    expect(shown(undefined, definitionWith({}), false)).toBe(true);
  });

  describe('o cartão da lista', () => {
    const wide = { layout: 'grid' as const, body: [{ type: 'title' as const }, { type: 'tags' as const }] };
    const narrow = { body: [{ type: 'title' as const }] };
    const bodyOf = (definition: ScreenDefinition, phone: boolean) =>
      renderHook(() => useListSurfaceViewModel(source, definition), phone ? { wrapper: onPhone } : {})
        .result.current.cardTemplate?.body;

    it('o desenho do celular vale só no celular', () => {
      const definition = definitionWith({ cardTemplate: wide, mobile: { enabled: true, card: narrow } });
      expect(bodyOf(definition, true)).toEqual(narrow.body);
      expect(bodyOf(definition, false)).toEqual(wide.body);
    });

    it('sem ele, o celular usa o cartão da tela; sem nenhum dos dois, o padrão', () => {
      expect(bodyOf(definitionWith({ cardTemplate: wide, mobile: { enabled: true } }), true)).toEqual(wide.body);
      expect(bodyOf(definitionWith({ mobile: { enabled: true } }), true)).toBeUndefined();
    });
  });
});
