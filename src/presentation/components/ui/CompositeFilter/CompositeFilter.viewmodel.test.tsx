// @vitest-environment jsdom
import type React from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCompositeFilterViewModel } from './CompositeFilter.viewmodel';
import type { FilterDef } from './CompositeFilter.viewmodel';

const DEFS: FilterDef[] = [
  { key: 'nome', label: 'Nome', type: 'text' },
  { key: 'situacao', label: 'Situação', type: 'multiselect', options: [] },
];

const setup = () => {
  const onChange = vi.fn();
  const { result } = renderHook(() => useCompositeFilterViewModel(DEFS, [], onChange));
  const type = (text: string) => {
    act(() => result.current.onInputFocus());
    act(() => result.current.onInputChange(text));
  };
  const enter = () => act(() => result.current.onInputKeyDown(
    { key: 'Enter', preventDefault: () => undefined } as React.KeyboardEvent,
  ));
  return { result, onChange, type, enter };
};

describe('CompositeFilter — digitar sem escolher o filtro', () => {
  it('o texto que não é nome de filtro vira busca no campo de texto, com Enter', () => {
    const { onChange, type, enter } = setup();
    type('Maria ');
    enter();
    expect(onChange).toHaveBeenCalledWith([{ key: 'nome', values: ['Maria'] }]);
  });

  it('o nome de um filtro continua vindo primeiro', () => {
    const { result, onChange, type, enter } = setup();
    type('situ');
    expect(result.current.filteredDefs.map((def) => def.key)).toEqual(['situacao']);
    enter();
    expect(onChange).not.toHaveBeenCalled();
    expect(result.current.activeDef?.key).toBe('situacao');
  });

  it('sem nada digitado, não sugere', () => {
    const { result, type } = setup();
    type(' ');
    expect(result.current.textSuggestions).toEqual([]);
  });
});
