// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { createSchemaContext } from '../../../domain/schema/pathResolver';
import type { SchemaScreen } from '../../../domain/schema/pathResolver';
import type { FieldDefinition } from '../../../domain/entities/entitySchemas';
import type { ReportSpec } from '../../../domain/schema/report/reportSpec';

const field = (partial: Partial<FieldDefinition> & { key: string }): FieldDefinition => ({
  label: partial.key,
  type: 'text',
  required: false,
  order: 0,
  origin: 'design',
  ...partial,
});

const SCREENS: SchemaScreen[] = [
  {
    id: 'processos',
    collection: 'cases',
    titleSingular: 'Processo',
    titleFieldKey: 'title',
    fields: [
      field({ key: 'title' }),
      field({ key: 'dueDate', type: 'date' }),
      field({ key: 'activeIds', type: 'reference', refEntity: 'persons', multi: true }),
      field({ key: 'passiveId', type: 'reference', refEntity: 'persons' }),
      field({ key: 'stage', type: 'select', options: [{ key: 'filed', label: 'Ajuizado' }] }),
    ],
  },
  {
    id: 'pessoas',
    collection: 'persons',
    titleSingular: 'Pessoa',
    titleFieldKey: 'name',
    fields: [field({ key: 'name' })],
  },
];

vi.mock('../useSchemaContext', () => ({
  useSchemaContext: () => createSchemaContext(SCREENS),
}));

/**
 * O rótulo do GRUPO, dublado com o que a listagem diria: a opção pelo rótulo, o id pelo título do
 * apontado. É o mesmo rótulo que a célula tem de usar — o que se prova aqui é a célula pedir a ele.
 */
const GROUP_LABELS: Record<string, string> = {
  'stage:filed': 'Ajuizado',
  'passivo:p3': 'Carla',
  'ativo:p1': 'Ana',
  'ativo:p2': 'Bruno',
};
vi.mock('./useReportGroupLabels', () => ({
  useReportGroupLabels: () => (entry: { dimension: string; key: string } | undefined) =>
    (entry ? GROUP_LABELS[`${entry.dimension}:${entry.key}`] ?? entry.key : ''),
}));

const { useReportCellText } = await import('./useReportCellText');
const { REPORT_DIMENSION_SLOT } = await import('../../../domain/schema/report/reportComputedDimension');

const SPEC: ReportSpec = {
  v: 1,
  dataset: {
    table: 'cases',
    dimensions: [
      { key: 'titulo', path: 'title' },
      { key: 'ativo', path: 'activeIds' },
      { key: 'passivo', path: 'passiveId' },
      { key: 'venc', path: 'dueDate' },
      { key: 'venc_mes', path: 'dueDate', granularity: 'month', timeZone: 'UTC' },
      { key: 'atraso', path: '', expression: 'dateDiff(today(), dueDate)' },
      { key: 'stage', path: 'stage' },
    ],
  },
  shape: { kind: 'tabular', columns: ['titulo', 'ativo', 'passivo', 'venc', 'venc_mes'] },
};

const cellOf = (record: Record<string, unknown>, dimensionKey: string): string => {
  const { result } = renderHook(() => useReportCellText(SPEC));
  const dimension = (SPEC.dataset.dimensions ?? []).find((one) => one.key === dimensionKey);
  return result.current(record, dimension!);
};

/**
 * O defeito que chegou à tela: a coluna de uma referência de VÁRIOS mostrava
 * `[object Object],[object Object]`. A linha chega hidratada, e o `String` de um registro não é o
 * nome dele — é o dado inteiro perdido sem uma palavra dizendo que se perdeu.
 */
describe('useReportCellText', () => {
  it('a referência de VÁRIOS vira a lista dos nomes', () => {
    const text = cellOf(
      { id: '1', activeIds: [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Bruno' }] },
      'ativo',
    );

    expect(text).toBe('Ana, Bruno');
  });

  it('a referência de UM vira o nome, e não o registro inteiro', () => {
    expect(cellOf({ id: '1', passiveId: { id: 'p3', name: 'Carla' } }, 'passivo')).toBe('Carla');
  });

  it('registro apontado sem título cai em "sem título", nunca no objeto cru', () => {
    const text = cellOf({ id: '1', passiveId: { id: 'p4' } }, 'passivo');

    expect(text).toContain('record.untitled');
    expect(text).not.toContain('object');
  });

  it('o campo comum continua passando intacto', () => {
    expect(cellOf({ id: '1', title: 'Ação de indenização' }, 'titulo')).toBe('Ação de indenização');
  });

  it('ausência é célula vazia', () => {
    expect(cellOf({ id: '1' }, 'passivo')).toBe('');
    expect(cellOf({ id: '1', activeIds: [] }, 'ativo')).toBe('');
  });

  /**
   * A data chegava do servidor como o `{}` que o codificador da callable faz de um `Date`, e a
   * coluna mostrava `[object Object]`. Ela atravessa como texto ISO, e aqui vira data de verdade —
   * o texto ISO cru é o formato do arquivo, não o que se lê numa tabela.
   */
  it('a data vira data, e não o texto ISO cru', () => {
    const text = cellOf({ id: '1', dueDate: '2026-03-01T12:00:00.000Z' }, 'venc');

    expect(text).toContain('2026');
    expect(text).not.toContain('T12:00');
    expect(text).not.toContain('object');
  });

  it('o corte declarado é honrado — quem escolheu "Por mês" vê o mês', () => {
    expect(cellOf({ id: '1', dueDate: '2026-03-01T12:00:00.000Z' }, 'venc_mes')).toBe('2026-03');
  });

  /**
   * #114: o caminho que para na própria referência não é hidratado, e a opção é gravada pela chave.
   * O detalhe de "Ajuizado" listava `filed`, e a parte contrária saía como o id cru — enquanto o
   * grupo, sobre o mesmo dado, dizia o nome.
   */
  it('a opção gravada pela chave sai pelo rótulo do grupo', () => {
    expect(cellOf({ id: '1', stage: 'filed' }, 'stage')).toBe('Ajuizado');
  });

  it('a referência NÃO hidratada sai pelo título, e não pelo id cru', () => {
    expect(cellOf({ id: '1', passiveId: 'p3' }, 'passivo')).toBe('Carla');
    expect(cellOf({ id: '1', activeIds: ['p1', 'p2'] }, 'ativo')).toBe('Ana, Bruno');
  });

  it('o campo que não guarda chave não passa pelo rótulo do grupo', () => {
    expect(cellOf({ id: '1', title: 'filed' }, 'titulo')).toBe('filed');
  });

  // A coluna da calculada saía em branco: lia `path`, que ela não tem (#5).
  it('a dimensão calculada mostra o valor que o servidor calculou', () => {
    expect(cellOf({ id: '1', dueDate: '2026-03-01', [REPORT_DIMENSION_SLOT]: { atraso: 12 } }, 'atraso')).toBe('12');
  });
});
