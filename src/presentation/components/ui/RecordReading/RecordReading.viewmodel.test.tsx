// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EntityRecord, FieldDefinition } from '../../../../domain/entities';
import type { MobileDetailNode } from '../../../../domain/schema/ui/mobileTemplate';
import type { ReadingNode } from '../../../shared/entityScreen/resolveRecordReading';

/** O desenho do registro no celular (#163): arranja os dados, não concede nem esconde. */

const state = { hidden: new Set<string>() };
const label = (value: string | null | undefined) => value ?? '';
vi.mock('../../../shared/i18n/useT', () => ({ useLabel: () => label, useT: () => label }));
vi.mock('../CustomFieldsSection/CustomFieldsSection.viewmodel', () => ({
  useCustomFieldsSectionViewModel: ({ fields }: { fields: FieldDefinition[] }) => ({
    groups: [{ section: null, fields }],
    isFieldHidden: (field: FieldDefinition) => state.hidden.has(field.key),
    referenceOpener: () => null,
  }),
}));
vi.mock('../../../hooks/useCustomFieldListing', () => ({
  useCustomFieldListing: () => ({
    displayValue: (values: object) => String(Object.values(values)[0]),
    fieldItem: (values: Record<string, unknown>, field: FieldDefinition) => ({ key: field.key, value: String(values[field.key]), type: 'text' }),
  }),
}));

const { useRecordReadingViewModel } = await import('./RecordReading.viewmodel');

const field = (key: string): FieldDefinition =>
  ({ key, label: `Rótulo ${key}`, type: 'text', required: false, order: 0, origin: 'plugin' }) as FieldDefinition;
const FIELDS = [field('name'), field('phone'), field('salary'), field('empty')];
const record = { id: 'r1', name: 'Ana', phone: '11 9999', salary: '900', empty: '' } as unknown as EntityRecord;

const read = (body: MobileDetailNode[] | null, hiddenWhen: (expression: string | undefined) => boolean = () => false) =>
  renderHook(() => useRecordReadingViewModel({
    collection: 'people', fields: FIELDS, values: {}, record, body, isHiddenWhen: hiddenWhen,
  })).result;

const placed = (nodes: readonly ReadingNode[]): string[] =>
  nodes.flatMap((node) => (node.kind === 'field' ? [node.fieldKey] : 'children' in node ? placed(node.children) : []));

const all = (keys: string[]): MobileDetailNode[] => [{ type: 'section', children: keys.map((key) => ({ type: 'field', field: key })) }];

describe('useRecordReadingViewModel', () => {
  it('sem desenho, os campos preenchidos na ordem do formulário', () => {
    state.hidden = new Set();
    const result = read(null);
    expect(result.current.drawn).toEqual([]);
    expect(result.current.groups[0].items.map((item) => item.key)).toEqual(['name', 'phone', 'salary']);
  });

  it('o campo que o formulário esconde continua escondido, mesmo posto no desenho — e não vira "Todos os campos"', () => {
    state.hidden = new Set(['salary']);
    const result = read(all(['name', 'phone', 'salary']));
    expect(placed(result.current.drawn)).toEqual(['name', 'phone']);
    expect(result.current.hasMore).toBe(false);
  });

  it('o preenchido que o desenho deixou de fora fica em "Todos os campos", que lista todos', () => {
    state.hidden = new Set();
    const result = read(all(['phone']));
    expect(result.current.hasMore).toBe(true);
    expect(result.current.isExpanded).toBe(false);
    act(() => result.current.toggleExpanded());
    expect(result.current.isExpanded).toBe(true);
    expect(result.current.groups[0].items.map((item) => item.key)).toEqual(['name', 'phone', 'salary']);
  });

  it('o campo que a condição do nó escondeu conta como deixado de fora', () => {
    state.hidden = new Set();
    const body: MobileDetailNode[] = [...all(['name', 'phone']), { type: 'field', field: 'salary', hiddenWhen: 'true' }];
    const result = read(body, (expression) => expression === 'true');
    expect(placed(result.current.drawn)).toEqual(['name', 'phone']);
    expect(result.current.hasMore).toBe(true);
  });

  it('o campo vazio só aparece com `showEmpty`, e o desenho que não rende nada cai na leitura padrão', () => {
    state.hidden = new Set();
    expect(read(all(['empty'])).current.drawn).toEqual([]);
    expect(placed(read([{ type: 'field', field: 'empty', showEmpty: true }]).current.drawn)).toEqual(['empty']);
  });

  it('a linha sem `justify` divide a largura por igual; a que diz, não', () => {
    state.hidden = new Set();
    const row = (justify?: 'between'): MobileDetailNode[] => [{ type: 'row', ...(justify ? { justify } : {}), children: [{ type: 'field', field: 'name' }] }];
    const even = (nodes: ReadingNode[]) => nodes.flatMap((node) => (node.kind === 'row' ? node.children : [])).map((node) => node.kind === 'field' && node.even);
    expect(even(read(row()).current.drawn)).toEqual([true]);
    expect(even(read(row('between')).current.drawn)).toEqual([false]);
  });
});
