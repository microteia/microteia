// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/services/stepMap.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { WorkflowStep } from '../entities/Workflow';

/**
 * Aplica `fn` a cada passo preservando a forma da árvore. A transformação vem ANTES da descida, para
 * que um `fn` que troque a configuração de um nó de controle não perca os filhos já reescritos.
 */
export const mapSteps = (
  steps: readonly WorkflowStep[] | undefined,
  fn: (step: WorkflowStep) => WorkflowStep,
): WorkflowStep[] => (steps ?? []).map((step) => {
  let next = fn(step);
  if (next.branches) {
    next = {
      ...next,
      branches: {
        whenTrue: mapSteps(next.branches.whenTrue, fn),
        whenFalse: mapSteps(next.branches.whenFalse, fn),
      },
    };
  }
  if (next.loop) {
    next = { ...next, loop: { ...next.loop, body: mapSteps(next.loop.body, fn) } };
  }
  if (next.switch) {
    next = {
      ...next,
      switch: {
        cases: next.switch.cases.map((one) => ({ ...one, steps: mapSteps(one.steps, fn) })),
        otherwise: mapSteps(next.switch.otherwise, fn),
      },
    };
  }
  if (next.parallel) {
    next = {
      ...next,
      parallel: { branches: next.parallel.branches.map((one) => ({ ...one, steps: mapSteps(one.steps, fn) })) },
    };
  }
  return next;
});
