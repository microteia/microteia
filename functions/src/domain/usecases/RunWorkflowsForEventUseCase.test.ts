import { describe, it, expect } from 'vitest';
import { isSwitchedOff, makeRunWorkflowsForEventUseCase } from './RunWorkflowsForEventUseCase';
import type { StepRegistry } from '../engine/StepRegistry';
import type { WorkflowContextHydrator } from '../engine/WorkflowContextHydrator';
import type { WorkflowServices } from '../entities/WorkflowContext';
import type { WorkflowDefinition, WorkflowEvent, WorkflowExecution } from '../entities/Workflow';
import type { IWorkflowDefinitionRepository } from '../repositories/IWorkflowDefinitionRepository';
import type { IWorkflowExecutionRepository } from '../repositories/IWorkflowExecutionRepository';

const registry: StepRegistry = { register: () => undefined, resolve: () => undefined, list: () => [] };

const services: WorkflowServices = {
  logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  now: () => new Date('2026-10-12T11:00:00Z'),
  timeZone: 'UTC',
};

const passthroughHydrator = {
  collectReferencedPaths: () => [],
  hydrate: async (event: unknown) => event,
} as unknown as WorkflowContextHydrator;

const definition = (overrides: Partial<WorkflowDefinition>): WorkflowDefinition => ({
  id: 'wf',
  tenantId: 't1',
  name: 'Automação',
  eventName: 'schedule',
  enabled: true,
  version: 1,
  condition: { kind: 'AlwaysTrue' },
  steps: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const event = (overrides: Partial<WorkflowEvent>): WorkflowEvent => ({
  id: 'ev',
  tenantId: 't1',
  name: 'schedule',
  payload: {},
  timestamp: new Date(),
  ...overrides,
});

const setup = (definitions: WorkflowDefinition[], deactivated: string[] = []) => {
  const executed: string[] = [];
  const journal: string[] = [];
  const claims = new Set<string>();
  const dateChecked: string[] = [];
  const queried: string[] = [];
  const definitionRepository: IWorkflowDefinitionRepository = {
    findEnabledByEvent: async (_tenantId, eventName) => {
      queried.push(eventName);
      return definitions.filter((one) => one.enabled && one.eventName === eventName);
    },
    findEnabledByEvents: async (_tenantId, eventNames) => {
      queried.push(...eventNames);
      return definitions.filter((one) => one.enabled && eventNames.includes(one.eventName));
    },
    findById: async (_tenantId, id) => definitions.find((one) => one.id === id) ?? null,
    findByRef: async (_tenantId, ref) => definitions.find((one) => one.id === ref) ?? null,
  };
  const executionRepository: IWorkflowExecutionRepository = {
    create: async (execution: WorkflowExecution) => {
      executed.push(execution.workflowDefinitionId);
      journal.push(`${execution.status}:${execution.id}`);
    },
    markRunning: async () => undefined,
    claimRunning: async (execution: WorkflowExecution) => {
      if (claims.has(execution.id)) return false;
      claims.add(execution.id);
      journal.push(`${execution.status}:${execution.id}`);
      return true;
    },
  } as unknown as IWorkflowExecutionRepository;
  const useCase = makeRunWorkflowsForEventUseCase(
    definitionRepository,
    executionRepository,
    registry,
    services,
    passthroughHydrator,
    {
      deactivatedPluginIds: async () => new Set(deactivated),
      onDateReachedSave: async (_event, dated) => {
        dateChecked.push(...dated.map((one) => one.id));
      },
    },
  );
  return { useCase, executed, queried, dateChecked, journal };
};

describe('RunWorkflowsForEventUseCase — alvo', () => {
  it('o evento com alvo acorda só a automação apontada, sem consultar as outras', async () => {
    const { useCase, executed, queried } = setup([definition({ id: 'a' }), definition({ id: 'b' })]);
    await useCase.execute(event({ target: 'b' }));
    expect(executed).toEqual(['b']);
    expect(queried).toEqual([]);
  });

  it('o alvo desligado, ou de outro gatilho, não roda', async () => {
    const { useCase, executed } = setup([
      definition({ id: 'off', enabled: false }),
      definition({ id: 'saved', eventName: 'medico.saved' }),
    ]);
    await useCase.execute(event({ target: 'off' }));
    await useCase.execute(event({ target: 'saved' }));
    await useCase.execute(event({ target: 'ghost' }));
    expect(executed).toEqual([]);
  });
});

describe('RunWorkflowsForEventUseCase — extensão desativada', () => {
  it('a automação de uma extensão desligada não roda; a do escritório e a compartilhada com uma ligada, sim', async () => {
    const { useCase, executed } = setup(
      [
        definition({ id: 'office', eventName: 'medico.saved' }),
        definition({ id: 'off', eventName: 'medico.saved', ownerPluginIds: ['com.x.off'] }),
        definition({ id: 'shared', eventName: 'medico.saved', ownerPluginIds: ['com.x.off', 'com.x.on'] }),
      ],
      ['com.x.off'],
    );
    await useCase.execute(event({ name: 'medico.saved' }));
    expect(executed.sort()).toEqual(['office', 'shared']);
  });

  it('isSwitchedOff só para quando TODAS as donas estão desligadas', () => {
    const off = new Set(['a']);
    expect(isSwitchedOff(definition({ ownerPluginIds: ['a'] }), off)).toBe(true);
    expect(isSwitchedOff(definition({ ownerPluginIds: ['a', 'b'] }), off)).toBe(false);
    expect(isSwitchedOff(definition({ ownerPluginIds: [] }), off)).toBe(false);
    expect(isSwitchedOff(definition({ ownerPluginIds: null }), off)).toBe(false);
  });
});

describe('RunWorkflowsForEventUseCase — gatilho de data na gravação', () => {
  it('a gravação pergunta, na mesma consulta, pelas automações de data da coleção, e não as executa como de gravação', async () => {
    const { useCase, executed, queried, dateChecked } = setup([
      definition({ id: 'on-save', eventName: 'prazo.saved' }),
      definition({ id: 'on-date', eventName: 'prazo.dateReached', dateReached: { field: 'dueDate', offset: '0d' } }),
      definition({ id: 'off', eventName: 'prazo.dateReached', ownerPluginIds: ['com.x.off'] }),
    ], ['com.x.off']);
    await useCase.execute(event({ name: 'prazo.saved', payload: { id: 'r1' } }));
    expect(queried).toEqual(['prazo.saved', 'prazo.dateReached']);
    expect(executed).toEqual(['on-save']);
    expect(dateChecked).toEqual(['on-date']);
  });

  it('o evento de data publicado pelo relógio roda a automação apontada', async () => {
    const { useCase, executed, dateChecked } = setup([
      definition({ id: 'on-date', eventName: 'prazo.dateReached' }),
    ]);
    await useCase.execute(event({ name: 'prazo.dateReached', target: 'on-date', payload: { id: 'r1' } }));
    expect(executed).toEqual(['on-date']);
    expect(dateChecked).toEqual([]);
  });
});

describe('RunWorkflowsForEventUseCase — orçamento de tempo da invocação', () => {
  const oneStep = definition({
    id: 'wf-step',
    eventName: 'medico.saved',
    steps: [{ id: 's1', stepDefinitionId: 'qualquer', type: 'Action', order: 0, configuration: {}, enabled: true }],
  });

  const capture = () => {
    const runs: WorkflowExecution[] = [];
    const useCase = makeRunWorkflowsForEventUseCase(
      {
        findEnabledByEvent: async () => [oneStep],
        findEnabledByEvents: async () => [oneStep],
        findById: async () => null,
        findByRef: async () => null,
      },
      { create: async (execution: WorkflowExecution) => { runs.push(execution); } } as IWorkflowExecutionRepository,
      registry,
      services,
      passthroughHydrator,
    );
    return { useCase, runs };
  };

  it('o `deadlineAt` da invocação chega ao motor: vencido, nenhum passo começa', async () => {
    const { useCase, runs } = capture();
    await useCase.execute(event({ name: 'medico.saved' }), undefined, { deadlineAt: services.now().getTime() - 1 });
    expect(runs[0].status).toBe('FAILED');
    expect(runs[0].logs.map((entry) => entry.message)).toContain('@core.automation/run.budget-exceeded');
  });

  it('sem `deadlineAt`, o comportamento é o de sempre', async () => {
    const { useCase, runs } = capture();
    await useCase.execute(event({ name: 'medico.saved' }));
    expect(runs[0].logs.map((entry) => entry.message)).not.toContain('@core.automation/run.budget-exceeded');
  });
});

describe('RunWorkflowsForEventUseCase — a execução nasce gravada (#6)', () => {
  it('grava RUNNING antes de rodar e o desfecho por cima, na mesma execução', async () => {
    const { useCase, journal } = setup([definition({ id: 'a' })]);
    await useCase.execute(event({ target: 'a' }));
    expect(journal).toHaveLength(2);
    const [started, finished] = journal;
    expect(started.startsWith('RUNNING:')).toBe(true);
    expect(finished).toBe(`SUCCESS:${started.slice('RUNNING:'.length)}`);
  });
});

/**
 * O barramento é reentregue (#110): cada automação tem a execução reservada com identidade fixa, e a
 * reentrega — ou a entrega dupla do Firestore — roda só o que não chegou a ser reservado.
 */
describe('RunWorkflowsForEventUseCase — reentrega sem rodar duas vezes (#110)', () => {
  it('a execução tem a identidade do evento e da automação', async () => {
    const { useCase, journal } = setup([definition({ id: 'a' })]);
    await useCase.execute(event({ id: 'ev-1' }));
    expect(journal).toEqual(['RUNNING:ev-1--a', 'SUCCESS:ev-1--a']);
  });

  it('a segunda entrega do mesmo evento acha as execuções reservadas e não roda nem grava nada', async () => {
    const { useCase, executed } = setup([definition({ id: 'a' }), definition({ id: 'b' })]);
    await useCase.execute(event({ id: 'ev-1' }));
    await useCase.execute(event({ id: 'ev-1' }));
    expect(executed).toEqual(['a', 'b']);
  });

  const failing = (opts: { beforeClaim?: string; afterClaim?: string }) => {
    const claims = new Set<string>();
    const failedOnce = new Set<string>();
    const recorded: string[] = [];
    const definitions = [definition({ id: 'a' }), definition({ id: 'b' }), definition({ id: 'c' })];
    const definitionRepository = {
      findEnabledByEvent: async () => definitions,
    } as unknown as IWorkflowDefinitionRepository;
    const hydrator = {
      collectReferencedPaths: (one: WorkflowDefinition) => [one.id],
      hydrate: async (raw: WorkflowEvent, paths: string[]) => {
        if (paths[0] === opts.beforeClaim && !failedOnce.has(paths[0])) {
          failedOnce.add(paths[0]);
          throw new Error(`hidratação de ${paths[0]}`);
        }
        return raw;
      },
    } as unknown as WorkflowContextHydrator;
    const executionRepository = {
      claimRunning: async (execution: WorkflowExecution) => {
        if (claims.has(execution.id)) return false;
        claims.add(execution.id);
        return true;
      },
      create: async (execution: WorkflowExecution) => {
        if (execution.workflowDefinitionId === opts.afterClaim) throw new Error(`histórico de ${opts.afterClaim}`);
        recorded.push(execution.workflowDefinitionId);
      },
    } as unknown as IWorkflowExecutionRepository;
    const useCase = makeRunWorkflowsForEventUseCase(definitionRepository, executionRepository, registry, services, hydrator);
    return { useCase, recorded };
  };

  it('a falha ANTES da reserva pede a reentrega, depois de rodar as outras; a reentrega roda só a que faltou', async () => {
    const { useCase, recorded } = failing({ beforeClaim: 'b' });
    await expect(useCase.execute(event({ id: 'ev-1' }))).rejects.toThrow('hidratação de b');
    expect(recorded).toEqual(['a', 'c']);
    await useCase.execute(event({ id: 'ev-1' }));
    expect(recorded).toEqual(['a', 'c', 'b']);
  });

  it('a falha DEPOIS da reserva é da automação: não pede a reentrega', async () => {
    const { useCase, recorded } = failing({ afterClaim: 'b' });
    await expect(useCase.execute(event({ id: 'ev-1' }))).resolves.toBeUndefined();
    expect(recorded).toEqual(['a', 'c']);
  });
});

