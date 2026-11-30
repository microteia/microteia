import type { AggregateBackfillState } from '../schema/aggregateBackfill';
import type { AggregateBackfillNotice } from './aggregateBackfillNotice';

/**
 * O aviso que a listagem de uma tela mostra sobre o preenchimento dos rollups dela (#62) — ou nenhum. É
 * INFORMAÇÃO, como o dos agregados: o kernel retoma sozinho, e só aparece o que explica um total.
 *
 * O registro que ficou FORA (`truncated`, no job dos rollups) é o que mais confunde: o balancete não fecha
 * com a soma das linhas, e a causa é uma chave do grupo vazia. É o único aviso que dura depois da passada.
 */
export const rollupBackfillNotice = (state: AggregateBackfillState | null): AggregateBackfillNotice | null => {
  if (!state) return null;

  if (state.status === 'running' && Object.keys(state.pending).length > 0) {
    return { messageKey: 'rollup.backfill.running', params: { count: String(state.processed) }, variant: 'info' };
  }

  if (state.status === 'done' && state.failed > 0) {
    return { messageKey: 'rollup.backfill.failed', params: { count: String(state.failed) }, variant: 'warning' };
  }

  if (state.status === 'done' && state.truncated > 0) {
    return { messageKey: 'rollup.backfill.left-out', params: { count: String(state.truncated) }, variant: 'info' };
  }

  return null;
};
