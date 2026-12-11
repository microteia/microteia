import { describe, expect, it } from 'vitest';
import { reportReferenceNeeds } from './reportReferenceNeeds';
import type { FieldDefinition } from '../../../domain/entities/entitySchemas';
import type { ReportResult } from '../../../domain/schema/report/reportResult';
import { MEMBER_REFERENCE_ENTITY } from '../../../domain/schema/memberVisibility';
import { REPORT_OTHERS_KEY } from '../../../domain/schema/report/reportSpec';
import type { ReportSpec } from '../../../domain/schema/report/reportSpec';

const field = (patch: Partial<FieldDefinition>): FieldDefinition => ({
  key: 'campo',
  label: 'Campo',
  type: 'text',
  required: false,
  order: 1,
  origin: 'design',
  ...patch,
});

const ctx = {
  screens: new Map([
    ['entryLines', {
      fields: [
        field({ key: 'account', type: 'reference', refEntity: 'accounts' }),
        field({ key: 'owner', type: 'reference', refEntity: MEMBER_REFERENCE_ENTITY }),
        field({ key: 'status', type: 'select' }),
        field({ key: 'debit', type: 'currency' }),
      ],
    }],
    ['accounts', { fields: [field({ key: 'company', type: 'reference', refEntity: 'companies' })] }],
    ['companies', { fields: [field({ key: 'name' })] }],
  ]),
} as never;

const spec = (dimensions: NonNullable<ReportSpec['dataset']['dimensions']>): ReportSpec => ({
  v: 1,
  dataset: { table: 'entryLines', dimensions, measures: [] },
  shape: { kind: 'summary', groupBy: dimensions.map((dimension) => ({ dimension: dimension.key })), values: [] },
} as unknown as ReportSpec);

const result = (patch: Partial<ReportResult>): ReportResult => ({
  shape: 'summary',
  columns: [],
  rows: [],
  totals: null,
  scanned: 0,
  complete: true,
  completeGroups: true,
  generatedAt: '2026-12-11T00:00:00.000Z',
  ...patch,
});

/**
 * O grupo e a coluna sobre uma referência mostravam "—": o servidor manda o id, e ninguém trazia os
 * registros apontados para a sessão nomeá-los (#136).
 */
describe('reportReferenceNeeds', () => {
  it('pede os ids crus das chaves de grupo e das colunas do pivô de uma dimensão de referência', () => {
    const needs = reportReferenceNeeds(
      spec([{ key: 'conta', path: 'account' }, { key: 'situacao', path: 'status' }]),
      ctx,
      'entryLines',
      result({
        rows: [
          { keys: [{ dimension: 'conta', key: 'b' }, { dimension: 'situacao', key: 'open' }], values: {}, count: 1, level: 1 },
          { keys: [{ dimension: 'conta', key: 'a' }], values: {}, count: 1, level: 0 },
        ],
        columns: [[{ dimension: 'conta', key: 'c' }]],
      }),
    );

    expect(needs.record).toEqual({ conta: ['a', 'b', 'c'] });
    expect(needs.fields.map((one) => [one.key, one.refEntity])).toEqual([['conta', 'accounts']]);
  });

  it('não pede o que já vem rotulado, o vazio nem o grupo residual do Top N', () => {
    const needs = reportReferenceNeeds(
      spec([{ key: 'conta', path: 'account' }]),
      ctx,
      'entryLines',
      result({
        rows: [
          { keys: [{ dimension: 'conta', key: 'node', label: '1.1 — Cash' }], values: {}, count: 1, level: 0 },
          { keys: [{ dimension: 'conta', key: '' }], values: {}, count: 1, level: 0 },
          { keys: [{ dimension: 'conta', key: REPORT_OTHERS_KEY }], values: {}, count: 1, level: 0 },
        ],
      }),
    );

    expect(needs).toEqual({ fields: [], record: {} });
  });

  it('pede o id cru dos registros da lista e do detalhe, e deixa de fora o apontado já hidratado', () => {
    const needs = reportReferenceNeeds(
      spec([{ key: 'conta', path: 'account' }]),
      ctx,
      'entryLines',
      result({ records: [{ account: 'x' }, { account: { id: 'y', title: 'Y' } }] }),
      [{ account: ['z', 'x'] }],
    );

    expect(needs.record).toEqual({ conta: ['x', 'z'] });
  });

  it('segue o caminho pela referência até a tela apontada no fim dele', () => {
    const needs = reportReferenceNeeds(
      spec([{ key: 'empresa', path: 'account.company' }]),
      ctx,
      'entryLines',
      result({ rows: [{ keys: [{ dimension: 'empresa', key: 'acme' }], values: {}, count: 1, level: 0 }] }),
    );

    expect(needs.fields.map((one) => one.refEntity)).toEqual(['companies']);
    expect(needs.record).toEqual({ empresa: ['acme'] });
  });

  it('membro não é coleção de registro, e a dimensão calculada não aponta nada', () => {
    const needs = reportReferenceNeeds(
      spec([{ key: 'dono', path: 'owner' }, { key: 'calc', path: '', expression: 'account' }]),
      ctx,
      'entryLines',
      result({ rows: [{ keys: [{ dimension: 'dono', key: 'u1' }, { dimension: 'calc', key: 'a' }], values: {}, count: 1, level: 0 }] }),
    );

    expect(needs).toEqual({ fields: [], record: {} });
  });

  it('sem resultado, nada a pedir', () => {
    expect(reportReferenceNeeds(spec([{ key: 'conta', path: 'account' }]), ctx, 'entryLines', null).record).toEqual({});
  });
});
