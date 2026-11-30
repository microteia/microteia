import { describe, expect, it } from 'vitest';
import { readAggregateBackfillState } from '../schema/aggregateBackfill';
import { rollupBackfillNotice } from './rollupBackfillNotice';

describe('o aviso do preenchimento dos rollups', () => {
  it('sem job, nada a dizer', () => {
    expect(rollupBackfillNotice(null)).toBeNull();
  });

  it('a passada em curso explica o relatório parcial', () => {
    expect(rollupBackfillNotice(readAggregateBackfillState({ status: 'running', pending: { totals: 'x' }, processed: 600 })))
      .toEqual({ messageKey: 'rollup.backfill.running', params: { count: '600' }, variant: 'info' });
  });

  it('a falha vem antes do registro que ficou fora', () => {
    expect(rollupBackfillNotice(readAggregateBackfillState({ status: 'done', failed: 2, truncated: 5 }))?.messageKey)
      .toBe('rollup.backfill.failed');
  });

  it('o registro com chave vazia explica um total menor que a soma das linhas', () => {
    expect(rollupBackfillNotice(readAggregateBackfillState({ status: 'done', truncated: 5 })))
      .toEqual({ messageKey: 'rollup.backfill.left-out', params: { count: '5' }, variant: 'info' });
    expect(rollupBackfillNotice(readAggregateBackfillState({ status: 'done' }))).toBeNull();
  });
});
