import { describe, expect, it, vi } from 'vitest';
import type { Script } from '../../../domain/entities/Script';
import type { WorkflowContext } from '../../../domain/entities/WorkflowContext';
import type { WorkflowQueryDeps } from '../query/runWorkflowQuery';
import type { WorkflowMutationDeps } from '../mutation/runWorkflowMutation';
import { makeScriptStepDefinition } from './ScriptStep';

/**
 * O Script que a automação de pacote chama grava com a origem dela — é por ela que a trava por estado
 * deixa passar (#124). Editado no escritório, o código que grava já não é o do pacote, e a origem fica.
 */
const { seen } = vi.hoisted(() => ({ seen: [] as unknown[] }));
vi.mock('../sandbox/runScriptSandbox', () => ({
  runScriptSandbox: vi.fn(async (_js: string, _input: unknown, context: WorkflowContext) => {
    seen.push(context.execution.source);
    return {};
  }),
}));


const script = (contentOrigin?: Script['contentOrigin']): Script => ({
  id: 's1',
  tenantId: 't1',
  name: 'Lançar',
  sourceTs: '',
  compiledJs: 'export default () => ({})',
  inputParams: [],
  outputParams: [],
  ...(contentOrigin ? { contentOrigin } : {}),
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

const run = async (found: Script) => {
  const step = makeScriptStepDefinition(
    { findById: async () => found, findByRef: async () => found },
    {} as WorkflowQueryDeps,
    {} as WorkflowMutationDeps,
  );
  const context = {
    event: { id: 'e', tenantId: 't1', name: 'x', payload: {}, timestamp: new Date(0) },
    outputs: {},
    variables: {},
    services: { logger: { info: () => undefined, warn: () => undefined, error: () => undefined }, now: () => new Date(0) },
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    execution: { id: 'x', workflowDefinitionId: 'wf', tenantId: 't1', source: { pluginId: 'com.acme', templateId: 'wf-post' } },
  } as unknown as WorkflowContext;
  await step.createExecutor().execute({ scriptId: 's1' }, context);
  return seen.pop();
};

describe('Script chamado por automação de pacote, sob a trava por estado (#124)', () => {
  it('o Script com o conteúdo de uma extensão grava com a origem da automação', async () => {
    expect(await run(script({ kind: 'extension', pluginId: 'com.acme', sourceRev: 1 }))).toEqual({ pluginId: 'com.acme', templateId: 'wf-post' });
  });

  it('o Script editado no escritório, ou sem procedência, grava sem origem', async () => {
    expect(await run(script({ kind: 'edit' }))).toBeNull();
    expect(await run(script())).toBeNull();
  });
});
