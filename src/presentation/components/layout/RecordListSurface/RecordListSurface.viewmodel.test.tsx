// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceDeviceContext } from '../../../../stores/useWorkspaceDevice';
import type { RecordListViewModel } from '../../../shared/entityScreen/useRecordListViewModel';
import { useListSurfaceViewModel } from './RecordListSurface.viewmodel';

const source = {
  canCreate: true,
  recordImport: {},
  getCardActions: vi.fn(() => [{ key: 'delete' }]),
} as unknown as RecordListViewModel;

describe('useListSurfaceViewModel', () => {
  it('no computador, a lista é a de sempre', () => {
    const { result } = renderHook(() => useListSurfaceViewModel(source));
    expect(result.current.vm).toBe(source);
  });

  it('no celular, não cria, não importa e não age pelo cartão', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDeviceContext.Provider value="phone">{children}</WorkspaceDeviceContext.Provider>
    );
    const { vm } = renderHook(() => useListSurfaceViewModel(source), { wrapper }).result.current;
    expect(vm.canCreate).toBe(false);
    expect(vm.recordImport).toBeNull();
    expect(vm.getCardActions({} as never)).toEqual([]);
  });
});
