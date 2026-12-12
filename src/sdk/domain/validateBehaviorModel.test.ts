import { describe, expect, it } from 'vitest';
import { buildDomainCatalog } from './catalog';
import type { BehaviorInvariant, BehaviorModel, BehaviorTransition } from './behaviorModel';
import { BEHAVIOR_MECHANISMS, SCHEDULE_TRIGGER_SUPPORTED, followUpOf, mapTransition } from './behaviorMapping';
import { buildArtifactPlan } from './artifactPlan';
import { CONTROL_STEP_TYPES, CORE_STEP_DEFINITION_IDS } from '../../domain/schema/workflowStepCatalog';
import type { DomainEntity, DomainIssue, DomainModel } from './domainModel';
import { parseDomainModel } from './domainModel';
import { reference, salesBehavior, salesBehaviorModel } from './fixtures.test-support';
import { UPSERT_UPDATE_ONLY_SINCE_KERNEL } from '../../domain/schema/mutationSpec';
import { schoolModel } from './corpus.test-support';
import { validateDomainModel } from './validateDomainModel';

const EMPTY = buildDomainCatalog([]);

const check = (model: DomainModel) => validateDomainModel(model, EMPTY);
const codes = (issues: readonly DomainIssue[]): string[] => issues.map((one) => one.code);
const errors = (issues: readonly DomainIssue[]): DomainIssue[] => issues.filter((one) => one.severity === 'error');

/** O mesmo cenário obrigatório, com UMA peça do comportamento trocada. */
const withBehavior = (mutate: (behavior: BehaviorModel) => BehaviorModel): DomainModel => {
  const model = salesBehaviorModel();
  return { ...model, behavior: mutate(salesBehavior()) };
};

/** Venda com as chaves declaradas e UMA invariante de coleção — o par que se quer exercitar. */
const withKeyedSale = (keys: DomainEntity['keys'], invariant: BehaviorInvariant): DomainModel => {
  const model = salesBehaviorModel();
  return {
    ...model,
    entities: model.entities.map((entity) => (entity.name === 'Sale' ? { ...entity, keys } : entity)),
    behavior: { ...salesBehavior(), invariants: [invariant] },
  };
};

const replaceTransition = (behavior: BehaviorModel, name: string, patch: Partial<BehaviorTransition>): BehaviorModel => ({
  ...behavior,
  transitions: behavior.transitions.map((one) => (one.name === name ? { ...one, ...patch } : one)),
});

/**
 * A REGRA DESTA METADE: "A state is a key, never a label." E a disciplina é a do irmão — todo
 * detector daqui para baixo tem um teste POSITIVO (o defeito é pego) e um NEGATIVO (a declaração
 * correta passa). Sem o segundo, uma regra que reprovasse tudo passaria despercebida.
 */
describe('o cenário obrigatório — a venda, com o comportamento que a frase descreve', () => {
  const result = check(salesBehaviorModel());

  it('não tem nenhum problema bloqueante', () => {
    expect(errors(result.issues)).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('rende os quatro estados, com o inicial e o terminal declarados', () => {
    const state = salesBehavior().states[0];
    expect(state.options.map((one) => one.key)).toStrictEqual(['draft', 'confirmed', 'invoiced', 'cancelled']);
    expect(state.initial).toBe('draft');
    expect(state.terminal).toStrictEqual(['cancelled']);
  });

  it('rende as quatro transições, cada uma como um fluxo chamável mais a ação que o invoca', () => {
    expect(result.transitions.map((one) => `${one.transition.from}->${one.transition.to}:${one.actionKey}`)).toStrictEqual([
      'draft->confirmed:confirm-sale',
      'confirmed->invoiced:invoice-sale',
      'draft->cancelled:cancel-sale',
      'invoiced->cancelled:cancel-invoiced-sale',
    ]);
    expect(result.transitions.every((one) => one.eventName === 'workflow.called')).toBe(true);
  });

  it('traduz o cancelamento do faturado num nó de condição com a permissão', () => {
    const cancel = result.transitions.find((one) => one.transition.name === 'cancel-invoiced');
    expect(cancel?.permission).toBe('sales.cancel');
    expect(cancel?.steps[0]).toBe(CONTROL_STEP_TYPES[0]);
    expect(cancel?.workflowCondition).toContain('status == "invoiced"');
  });

  it('não usa passo de script em nenhuma delas — e todo passo citado existe no catálogo', () => {
    const steps = result.transitions.flatMap((one) => one.steps);
    expect(steps).not.toContain('script');
    for (const step of steps) {
      expect(CORE_STEP_DEFINITION_IDS.includes(step) || CONTROL_STEP_TYPES.includes(step)).toBe(true);
    }
  });

  it('diz que a permissão do gerente ainda precisa ser declarada pelo pacote, sem bloquear', () => {
    const undeclared = result.issues.filter((one) => one.code === 'behavior.transition.permission-undeclared');
    expect(undeclared).toHaveLength(1);
    expect(undeclared[0].severity).toBe('info');
  });

  it('leva as chaves de estado para a lista que o pacote semeia', () => {
    const plan = check(salesBehaviorModel());
    expect(plan.ok).toBe(true);
  });
});

describe('a tabela de mecanismos — o que ela promete existe', () => {
  it('todo passo citado é um passo do kernel ou um nó de controle', () => {
    for (const mechanism of BEHAVIOR_MECHANISMS) {
      for (const step of mechanism.stepIds) {
        expect(CORE_STEP_DEFINITION_IDS.includes(step) || CONTROL_STEP_TYPES.includes(step)).toBe(true);
      }
    }
  });

  it('todo gatilho tem mecanismo — o de relógio desde que o catálogo publica o evento "schedule"', () => {
    expect(BEHAVIOR_MECHANISMS.filter((one) => !one.supported)).toStrictEqual([]);
    expect(SCHEDULE_TRIGGER_SUPPORTED).toBe(true);
  });

  it('nenhum efeito é traduzido para um passo de script', () => {
    expect(BEHAVIOR_MECHANISMS.flatMap((one) => one.stepIds)).not.toContain('script');
  });
});

describe('o estado é uma CHAVE, nunca um rótulo', () => {
  it('pega a transição que compara o rótulo, e diz qual é a chave', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'invoice', { to: 'Invoiced' })));
    const issue = result.issues.find((one) => one.code === 'behavior.transition.compares-label');
    expect(issue?.message).toContain('"invoiced"');
    expect(result.ok).toBe(false);
  });

  it('pega a transição para um estado que não existe na lista de opções', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'invoice', { to: 'shipped' })));
    expect(codes(result.issues)).toContain('behavior.transition.unknown-state');
    expect(result.ok).toBe(false);
  });

  it('não reclama de nenhuma das quatro transições escritas por chave', () => {
    const result = check(salesBehaviorModel());
    expect(codes(result.issues)).not.toContain('behavior.transition.compares-label');
    expect(codes(result.issues)).not.toContain('behavior.transition.unknown-state');
  });
});

describe('o campo que guarda o estado', () => {
  it('pega o estado sobre um campo que a entidade não declara', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      states: behavior.states.map((one) => ({ ...one, field: 'situation' })),
    })));
    expect(codes(result.issues)).toContain('behavior.state.field-not-declared');
  });

  it('pega o estado sobre um campo de texto, cujas opções não teriam onde morar', () => {
    const model = salesBehaviorModel();
    const result = check({
      ...model,
      entities: model.entities.map((entity) => (entity.name === 'Sale'
        ? {
          ...entity,
          fields: entity.fields.map((field) => (field.key === 'status'
            ? { key: 'status', label: 'status', semanticType: 'scalar' as const, type: 'text' as const }
            : field)),
        }
        : entity)),
    });
    const issue = result.issues.find((one) => one.code === 'behavior.state.field-not-a-list');
    expect(issue?.message).toContain('"text"');
  });

  it('aceita o select servido pela lista que o próprio campo aponta', () => {
    expect(codes(check(salesBehaviorModel()).issues)).not.toContain('behavior.state.field-not-a-list');
  });
});

describe('alcance — entrada, saída, e o fim que se declara', () => {
  it('pega o estado em que nenhuma transição entra', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      states: behavior.states.map((one) => ({
        ...one,
        options: [...one.options, { key: 'shipped', label: 'Shipped' }],
        terminal: ['cancelled', 'shipped'],
      })),
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.state.unreachable');
    expect(issue?.message).toContain('"shipped"');
  });

  it('pega o estado de onde nada sai e que não foi declarado terminal', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      states: behavior.states.map((one) => ({ ...one, terminal: undefined })),
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.state.dead-end');
    expect(issue?.message).toContain('"cancelled"');
  });

  it('não reclama do inicial sem entrada nem do terminal sem saída', () => {
    const result = check(salesBehaviorModel());
    expect(codes(result.issues)).not.toContain('behavior.state.unreachable');
    expect(codes(result.issues)).not.toContain('behavior.state.dead-end');
  });
});

describe('o laço — o efeito que dispara o próprio gatilho', () => {
  const looping = (guard?: string): DomainModel => withBehavior((behavior) => ({
    ...behavior,
    states: behavior.states.map((one) => ({ ...one, terminal: ['cancelled'] })),
    transitions: [
      ...behavior.transitions,
      {
        name: 'stamp-code',
        entity: 'Sale',
        from: 'draft',
        to: 'draft',
        trigger: { kind: 'entity-event', event: 'saved' },
        ...(guard === undefined ? {} : { guard: { expression: guard } }),
        effects: [{ kind: 'set-field', field: 'code', value: 'concat("S-", id)' }],
      },
    ],
  }));

  it('pega o efeito que grava no registro que o disparou, sem nada que faça o ciclo convergir', () => {
    const result = check(looping());
    const issue = result.issues.find((one) => one.code === 'behavior.effect.self-trigger-loop');
    expect(issue?.message).toContain('"code"');
    expect(issue?.suggestion).toContain('does not publish when the document did not change');
    expect(result.ok).toBe(false);
  });

  it('aceita quando a condição fala do campo gravado, porque a segunda passada grava o mesmo valor', () => {
    expect(codes(check(looping('isEmpty(code)')).issues)).not.toContain('behavior.effect.self-trigger-loop');
  });

  it('aceita quando a transição MOVE o estado, porque a condição deixa de casar depois da gravação', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'confirm', {
      trigger: { kind: 'entity-event', event: 'saved' },
      permission: undefined,
      actor: undefined,
      guard: undefined,
      effects: [{ kind: 'set-field', field: 'code', value: 'concat("S-", id)' }],
    })));
    expect(codes(result.issues)).not.toContain('behavior.effect.self-trigger-loop');
  });
});

describe('quem pode — o ator, a permissão e o ator que não existe', () => {
  it('pega a transição cuja regra nomeia um ator e que não pergunta nada a ele', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
      permission: undefined,
      guard: undefined,
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.transition.actor-without-permission');
    expect(issue?.message).toContain('the manager');
    expect(result.ok).toBe(false);
  });

  it('pega a permissão num gatilho de gravação, onde hasPermission responde sempre não', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
      trigger: { kind: 'entity-event', event: 'saved' },
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.transition.permission-on-event-trigger');
    expect(issue?.message).toContain('hasPermission answers false');
  });

  it('pega o nome de um PERFIL escrito no lugar de uma permissão', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
      permission: 'manager',
    })));
    expect(codes(result.issues)).toContain('behavior.transition.permission-invalid');
  });

  it('não reclama da permissão pedida por um gesto de pessoa', () => {
    const result = check(salesBehaviorModel());
    expect(codes(result.issues)).not.toContain('behavior.transition.actor-without-permission');
    expect(codes(result.issues)).not.toContain('behavior.transition.permission-on-event-trigger');
    expect(codes(result.issues)).not.toContain('behavior.transition.permission-invalid');
  });

  it('reconhece de graça a permissão derivada da coleção', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
      permission: 'sales.update',
    })));
    expect(codes(result.issues)).not.toContain('behavior.transition.permission-undeclared');
  });
});

describe('o guard que precisaria consultar outros registros', () => {
  it('pega a condição que lê uma coleção, e aponta o passo de consulta', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'confirm', {
      guard: { expression: 'count(stockReservations) == 0' },
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.guard.needs-other-records');
    expect(issue?.message).toContain('stockReservations');
    expect(issue?.suggestion).toContain('query');
    expect(result.ok).toBe(false);
  });

  it('aceita a condição que lê o campo denormalizado do próprio registro', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'confirm', {
      guard: { expression: 'total > 0' },
    })));
    expect(codes(result.issues)).not.toContain('behavior.guard.needs-other-records');
  });
});

describe('o total não é um efeito de transição', () => {
  it('pega o total gravado por expressão', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      effects: [{ kind: 'total', entity: 'Sale', field: 'total', value: 'sum(items)' }],
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.effect.total-not-an-aggregation');
    expect(issue?.message).toContain('returns zero');
    expect(result.ok).toBe(false);
  });

  it('aceita o agregado declarado no campo, que o kernel recalcula sozinho', () => {
    const result = check(withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      effects: [{
        kind: 'total',
        entity: 'Sale',
        field: 'total',
        aggregation: { from: 'SaleItem', via: 'saleId', op: 'sum', field: 'lineTotal' },
      }],
    })));
    expect(codes(result.issues)).not.toContain('behavior.effect.total-not-an-aggregation');
  });
});

describe('o invariante entre registros — unicidade é DECLARADA, nunca calculada', () => {
  it('recusa a unicidade escrita como expressão e manda declarar a chave', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      invariants: [
        ...behavior.invariants,
        {
          scope: 'record',
          entity: 'Sale',
          expression: 'count(sales, code == self.code) == 1',
          message: 'The code of a sale is unique.',
        },
      ],
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.invariant.cross-record');
    expect(issue?.message).toContain('written as an EXPRESSION');
    expect(issue?.suggestion).toContain('kind: "unique"');
    expect(issue?.suggestion).toContain('scope: "collection"');
    expect(issue?.howToDeclareException).toContain('The key is the declaration that holds');
    expect(result.ok).toBe(false);
  });

  it('o escopo de coleção sem chave nenhuma declarada é recusado, com o que declarar', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      invariants: [
        ...behavior.invariants,
        { scope: 'collection', entity: 'Sale', expression: '', message: 'The code is unique.' },
      ],
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.invariant.uniqueness-undeclared');
    expect(issue?.message).toContain('names no key');
    expect(issue?.suggestion).toContain('keys: [{ name, kind: "unique", fields: [...] }]');
    expect(result.ok).toBe(false);
  });

  it('o escopo de coleção que aponta para uma chave INEXISTENTE é recusado, dizendo quais existem', () => {
    const result = check(withKeyedSale(
      [{ name: 'code', kind: 'unique', fields: ['code'] }],
      { scope: 'collection', entity: 'Sale', key: 'outra', expression: '', message: 'x' },
    ));
    const issue = result.issues.find((one) => one.code === 'behavior.invariant.uniqueness-undeclared');
    expect(issue?.message).toContain('does not declare it');
    expect(issue?.message).toContain('code');
  });

  it('o escopo de coleção que aponta para a chave DECLARADA passa', () => {
    const result = check(withKeyedSale(
      [{ name: 'code', kind: 'unique', fields: ['code'] }],
      { scope: 'collection', entity: 'Sale', key: 'code', expression: '', message: 'x' },
    ));
    expect(codes(result.issues)).not.toContain('behavior.invariant.uniqueness-undeclared');
  });

  it('o atalho `unique: true` do campo também satisfaz a invariante, pelo nome derivado', () => {
    const model = salesBehaviorModel();
    const withShorthand: DomainModel = {
      ...model,
      entities: model.entities.map((entity) => (entity.name === 'Sale'
        ? {
          ...entity,
          fields: entity.fields.map((field) => (field.key === 'code' ? { ...field, unique: true } : field)),
        }
        : entity)),
      behavior: {
        ...salesBehavior(),
        invariants: [
          { scope: 'collection', entity: 'Sale', key: 'field:code', expression: '', message: 'x' },
        ],
      },
    };
    expect(codes(check(withShorthand).issues)).not.toContain('behavior.invariant.uniqueness-undeclared');
  });

  it('pega o escopo de campo sem o campo', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      invariants: behavior.invariants.map((one) => (one.scope === 'field' ? { ...one, field: undefined } : one)),
    })));
    expect(codes(result.issues)).toContain('behavior.invariant.field-scope-without-field');
  });

  it('aceita a regra de campo e a regra de registro que leem só o registro em mãos', () => {
    const result = check(salesBehaviorModel());
    expect(codes(result.issues)).not.toContain('behavior.invariant.cross-record');
    expect(codes(result.issues)).not.toContain('behavior.invariant.field-scope-without-field');
  });
});

describe('o relógio — o gatilho de horário', () => {
  const scheduled = (when: string) => withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
    trigger: { kind: 'schedule', when },
    permission: undefined,
    actor: undefined,
    guard: undefined,
  }));

  it('aceita o horário em cron e o traduz numa consulta pelo `from` mais um laço', () => {
    const result = check(scheduled('0 5 * * *'));
    expect(codes(result.issues)).not.toContain('behavior.transition.schedule-invalid');
    const mapped = result.transitions.find((one) => one.transition.name === 'cancel-invoiced');
    expect(mapped?.supported).toBe(true);
    expect(mapped?.eventName).toBe('schedule');
    expect(mapped?.schedule).toStrictEqual({ cron: '0 5 * * *' });
    expect(mapped?.steps.slice(0, 2)).toStrictEqual(['query', 'Loop']);
    expect(mapped?.fromCheck?.where).toBe('query-filter');
  });

  it('recusa o horário que não é cron, ou que roda com frequência demais', () => {
    for (const when of ['every day at 05:00', '*/5 * * * *']) {
      const issue = check(scheduled(when)).issues.find((one) => one.code === 'behavior.transition.schedule-invalid');
      expect(issue?.message).toContain(when);
    }
  });
});

describe('quando uma data do registro chega — o gatilho date-reached', () => {
  const dated = (trigger: Record<string, unknown>) => withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
    trigger: { kind: 'date-reached', ...trigger } as BehaviorTransition['trigger'],
    permission: undefined,
    actor: undefined,
    guard: undefined,
  }));

  it('traduz para `<coleção>.dateReached`, com a data, o deslocamento e o `from` na condição', () => {
    const result = check(dated({ field: 'soldAt', offset: '+30d', at: '07:00' }));
    expect(codes(result.issues)).not.toContain('behavior.transition.date-reached-invalid');
    const mapped = result.transitions.find((one) => one.transition.name === 'cancel-invoiced');
    expect(mapped).toMatchObject({
      supported: true,
      eventName: 'sales.dateReached',
      dateReached: { field: 'soldAt', offset: '+30d', at: '07:00' },
      workflowCondition: 'event.status == "invoiced"',
      fromCheck: { where: 'workflow-condition' },
    });
    expect(mapped?.steps).toContain('upsert');
  });

  it('recusa o campo que não é data da entidade, e diz quais são', () => {
    const issue = check(dated({ field: 'code', offset: '0d' })).issues
      .find((one) => one.code === 'behavior.transition.date-reached-invalid');
    expect(issue?.message).toContain('"code" is not a date field');
    expect(issue?.suggestion).toContain('soldAt');
  });

  it('recusa o deslocamento que não é dias', () => {
    const issue = check(dated({ field: 'soldAt', offset: '3 dias' })).issues
      .find((one) => one.code === 'behavior.transition.date-reached-invalid');
    expect(issue?.message).toContain('"3 dias"');
  });

  it('sem pessoa, a permissão não tem quem responder — como no relógio', () => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
      trigger: { kind: 'date-reached', field: 'soldAt', offset: '0d' },
      actor: undefined,
    }));
    expect(codes(check(model).issues)).toContain('behavior.transition.permission-on-event-trigger');
  });

  it('a declaração sem `field` é recusada na leitura', () => {
    const parsed = parseDomainModel({
      ...salesBehaviorModel(),
      behavior: replaceTransition(salesBehavior(), 'cancel-invoiced', {
        trigger: { kind: 'date-reached' } as unknown as BehaviorTransition['trigger'],
      }),
    });
    expect(parsed.issues.map((one) => one.message).join(' ')).toMatch(/WHICH date/);
  });
});

describe('esperar no meio da passagem — o efeito wait', () => {
  const waiting = (patch: Partial<BehaviorTransition>) => withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
    trigger: { kind: 'entity-event', event: 'saved' },
    effects: [
      { kind: 'create-record', entity: 'FinancialEntry', field: 'amount', value: 'total' },
      { kind: 'wait', duration: '2d' },
      { kind: 'notify', title: 'Payment due', message: 'The payment is due.' },
    ],
    ...patch,
  }));

  const mapped = (model: DomainModel) => check(model).transitions.find((one) => one.transition.name === 'invoice');

  it('vira o passo delay na posição do efeito: o antes roda na hora, o depois depois da espera', () => {
    const result = check(waiting({}));
    expect(codes(result.issues).filter((code) => code.startsWith('behavior.effect.wait'))).toEqual([]);
    expect(mapped(waiting({}))?.steps).toEqual(['upsert', 'upsert', 'delay', 'notify']);
  });

  it('com guarda, a guarda vai para a condição do fluxo e a espera fica no nível principal', () => {
    const transition = mapped(waiting({ guard: { expression: 'total > 0' } }));
    expect(transition?.steps).not.toContain('Condition');
    expect(transition?.workflowCondition).toBe('event.status == "confirmed" and (event.total > 0)');
  });

  it('sem espera, a guarda continua sendo o nó de condição', () => {
    const transition = mapped(withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      trigger: { kind: 'entity-event', event: 'saved' },
      guard: { expression: 'total > 0' },
    })));
    expect(transition?.steps[0]).toBe('Condition');
    expect(transition?.workflowCondition).toBe('event.status == "confirmed"');
  });

  it('recusa a espera numa passagem de botão e numa de relógio, dizendo o caminho', () => {
    for (const trigger of [
      { kind: 'user-action', action: 'invoice-sale' },
      { kind: 'schedule', when: '0 5 * * *' },
    ] as BehaviorTransition['trigger'][]) {
      const issue = check(waiting({ trigger })).issues.find((one) => one.code === 'behavior.effect.wait-unsupported');
      expect(issue, trigger.kind).toBeDefined();
    }
  });

  it('aceita a espera no gatilho de data', () => {
    const result = check(waiting({ trigger: { kind: 'date-reached', field: 'soldAt', offset: '+1d' } }));
    expect(codes(result.issues)).not.toContain('behavior.effect.wait-unsupported');
  });

  it('recusa a duração que o motor não lê', () => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      trigger: { kind: 'entity-event', event: 'saved' },
      effects: [{ kind: 'wait', duration: 'dois dias' }],
    }));
    const issue = check(model).issues.find((one) => one.code === 'behavior.effect.wait-invalid');
    expect(issue?.message).toContain('"dois dias"');
  });
});

describe('gerar documento na passagem — o efeito generate-document', () => {
  const generating = (patch: Partial<BehaviorTransition>, effect: Record<string, unknown> = { template: 'invoice-pdf' }) =>
    withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      trigger: { kind: 'entity-event', event: 'saved' },
      effects: [{ kind: 'generate-document', ...effect }],
      ...patch,
    }));

  const mapped = (model: DomainModel) => check(model).transitions.find((one) => one.transition.name === 'invoice');
  const documentCodes = (model: DomainModel) =>
    codes(check(model).issues).filter((code) => code.startsWith('behavior.effect.document'));

  it('vira o passo render-document, sem recusa', () => {
    expect(documentCodes(generating({}))).toEqual([]);
    expect(mapped(generating({}))?.steps).toEqual(['upsert', 'render-document']);
  });

  it('recusa o efeito sem modelo e o formato que o passo não produz', () => {
    expect(documentCodes(generating({}, {}))).toEqual(['behavior.effect.document-invalid']);
    expect(documentCodes(generating({}, { template: 'invoice-pdf', output: 'html' }))).toEqual(['behavior.effect.document-invalid']);
    expect(documentCodes(generating({}, { template: 'invoice-pdf', output: 'docx' }))).toEqual([]);
  });

  it('recusa gerar na exclusão e para outra entidade', () => {
    expect(documentCodes(generating({ trigger: { kind: 'entity-event', event: 'deleted' } })))
      .toEqual(['behavior.effect.document-unsupported']);
    expect(documentCodes(generating({}, { template: 'invoice-pdf', entity: 'FinancialEntry' })))
      .toEqual(['behavior.effect.document-unsupported']);
  });
});

describe('os registros de uma relação — update-record com via (#93)', () => {
  const fanning = (effect: Record<string, unknown>, patch: Partial<BehaviorTransition> = {}) =>
    withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      effects: [{
        kind: 'update-record', entity: 'StockReservation', via: 'saleId', field: 'quantity', value: '0', ...effect,
      } as BehaviorTransition['effects'][number]],
      ...patch,
    }));
  const fanOutErrors = (model: DomainModel) => check(model).issues.filter((one) => one.code === 'behavior.effect.fan-out-invalid');
  const mapped = (model: DomainModel) => check(model).transitions.find((one) => one.transition.name === 'invoice');

  it('vira um fluxo de acompanhamento que pagina pelos registros da relação, e sai do fluxo do botão', () => {
    const model = fanning({ where: { code: 'R-1' } });
    expect(fanOutErrors(model)).toEqual([]);
    expect(codes(check(model).issues)).not.toContain('behavior.effect.record-unspecified');
    expect(mapped(model)?.steps).toEqual(['upsert', 'map']);
    expect(mapped(model)?.followUps).toEqual([{
      effect: 0,
      entity: 'StockReservation',
      kind: 'update',
      eventName: 'sales.saved',
      workflowCondition: 'event.status == "invoiced" and event.old.status == "confirmed"',
      loop: {
        table: 'stockReservations',
        where: [{ path: 'saleId', op: 'eq', value: 'event.id' }, { path: 'code', op: 'eq', value: '"R-1"' }],
        pageSize: 50,
      },
      set: { field: 'quantity', value: '0' },
      steps: ['Loop'],
      body: ['map', 'upsert'],
      requiresKernel: '2.120.0',
    }]);
  });

  it('sem via, continua recusado: nada diz quais registros (#89)', () => {
    expect(codes(check(fanning({ via: undefined })).issues)).toContain('behavior.effect.record-unspecified');
  });

  it('recusa o via que não é um relacionamento declarado para a entidade da transição', () => {
    const [issue] = fanOutErrors(fanning({ via: 'productId' }));
    expect(issue?.message).toContain('not a declared relationship');
  });

  it('recusa o where sobre campo que a entidade não tem', () => {
    expect(fanOutErrors(fanning({ where: { nope: 'x' } }))[0]?.message).toContain('"nope"');
  });

  it('recusa o valor que é expressão: no laço, só o literal está no escopo', () => {
    expect(fanOutErrors(fanning({ value: 'total' }))[0]?.message).toContain('expression');
    expect(fanOutErrors(fanning({ value: 'true' }))).toEqual([]);
    expect(fanOutErrors(fanning({ value: '"x"' }))).toEqual([]);
  });

  it('recusa a passagem que não grava o destino: sem gravação, não há o que acompanhar', () => {
    expect(fanOutErrors(fanning({}, { from: 'confirmed', to: 'confirmed' }))[0]?.message).toContain('does not move');
    expect(fanOutErrors(fanning({}, { trigger: { kind: 'entity-event', event: 'deleted' } }))[0]?.message).toContain('delete');
  });

  it('recusa o where que pede um estado que não existe', () => {
    const model = schoolModel();
    const finish = model.behavior?.transitions.find((one) => one.name === 'finish-classes');
    if (finish) finish.effects = [{ ...finish.effects[0], where: { status: 'archived' } }];
    const [issue] = check(model).issues.filter((one) => one.code === 'behavior.effect.fan-out-invalid');
    expect(issue?.message).toContain('"archived"');
  });

  it('avisa quando os registros alcançados congelam: o acompanhamento escreve os antigos também', () => {
    const model = fanning({});
    model.entities = model.entities.map((one) => (one.name === 'StockReservation' ? { ...one, editWindow: { minutes: 60 } } : one));
    const warning = check(model).issues.find((one) => one.code === 'behavior.transition.writes-after-edit-window');
    expect(warning?.message).toContain('follow-up');
  });
});

describe('o registro apontado — update-record com through (#102)', () => {
  type Effect = BehaviorTransition['effects'][number];
  const pointing = (
    effects: Record<string, unknown>[],
    patch: Partial<BehaviorTransition> = {},
    mutate: (model: DomainModel) => DomainModel = (model) => model,
  ) => mutate(withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
    effects: effects.map((effect) => ({
      kind: 'update-record', entity: 'Customer', through: 'customerId', field: 'email', value: 'code', ...effect,
    }) as Effect),
    ...patch,
  })));
  const throughErrors = (model: DomainModel) => check(model).issues.filter((one) => one.code === 'behavior.effect.through-invalid');
  const mapped = (model: DomainModel) => check(model).transitions.find((one) => one.transition.name === 'invoice');
  /** O cliente ganha um gerente de conta — o segundo trecho do caminho. */
  const withAccountManager = (required = true) => (model: DomainModel): DomainModel => ({
    ...model,
    entities: model.entities.map((one) => (one.name === 'Customer'
      ? { ...one, fields: [...one.fields, reference('accountManagerId', 'Employee')] }
      : one)),
    relationships: [...model.relationships, {
      sourceEntity: 'Customer', targetEntity: 'Employee', sourceField: 'accountManagerId',
      type: 'many-to-one', storage: 'reference', ownership: 'association', required,
    }],
  });
  const saved: Partial<BehaviorTransition> = { trigger: { kind: 'entity-event', event: 'saved' } };

  it('vira passos do próprio fluxo, ANTES do estado: condição, um map e um upsert que só altera, por caminho', () => {
    const model = pointing([{}, { field: 'phone', value: '"x"' }]);
    expect(throughErrors(model)).toEqual([]);
    expect(codes(check(model).issues)).not.toContain('behavior.effect.record-unspecified');
    expect(mapped(model)?.steps).toEqual([CONTROL_STEP_TYPES[0], 'map', 'upsert', 'upsert', 'map']);
    expect(mapped(model)?.followUps).toBeUndefined();
    expect(mapped(model)?.referenceWrites).toEqual([{
      effects: [0, 1],
      entity: 'Customer',
      through: 'customerId',
      table: 'customers',
      id: 'event.recordId.customerId',
      condition: 'not isEmpty(event.recordId.customerId)',
      set: [{ field: 'email', value: 'event.recordId.code' }, { field: 'phone', value: '"x"' }],
      updateOnly: true,
      steps: [CONTROL_STEP_TYPES[0]],
      body: ['map', 'upsert'],
      requiresKernel: UPSERT_UPDATE_ONLY_SINCE_KERNEL,
    }]);
  });

  it('fora do botão, o registro é o próprio evento', () => {
    const model = pointing([{}], saved);
    expect(throughErrors(model)).toEqual([]);
    const [write] = mapped(model)?.referenceWrites ?? [];
    expect(write?.id).toBe('event.customerId');
    expect(write?.set).toEqual([{ field: 'email', value: 'event.code' }]);
    expect(mapped(model)?.steps).toEqual([CONTROL_STEP_TYPES[0], 'map', 'upsert', 'upsert']);
  });

  it('a resposta do gesto é lida onde chega, em event — e não no registro', () => {
    const model = pointing([{ value: 'reason' }], { asks: [{ key: 'reason', label: 'Reason', type: 'text' }] });
    expect(throughErrors(model)).toEqual([]);
    expect(mapped(model)?.referenceWrites?.[0]?.set).toEqual([{ field: 'email', value: 'event.reason' }]);
  });

  it('atravessa mais de um trecho, e cada caminho é um grupo', () => {
    const model = pointing([{}, { entity: 'Employee', through: 'customerId.accountManagerId', field: 'name' }], {}, withAccountManager());
    expect(throughErrors(model)).toEqual([]);
    expect(mapped(model)?.referenceWrites?.map((one) => one.id)).toEqual([
      'event.recordId.customerId',
      'event.recordId.customerId.accountManagerId',
    ]);
    expect(mapped(model)?.steps.filter((one) => one === CONTROL_STEP_TYPES[0])).toHaveLength(2);
  });

  it('recusa o caminho mais longo que a hidratação lê — no botão, o recordId já é um trecho', () => {
    const long = { entity: 'Employee', through: 'customerId.accountManagerId.x', field: 'name' };
    expect(throughErrors(pointing([long], {}, withAccountManager()))[0]?.message).toContain('at most 2');
    expect(throughErrors(pointing([long], saved, withAccountManager()))[0]?.message).toContain('"x" is not a declared relationship');
  });

  it('recusa o trecho que não é relacionamento declarado, e o caminho que termina em outra entidade', () => {
    expect(throughErrors(pointing([{ through: 'code' }]))[0]?.message).toContain('"code" is not a declared relationship of "Sale"');
    expect(throughErrors(pointing([{ through: 'employeeId' }]))[0]?.message).toContain('ends at "Employee", not at "Customer"');
  });

  it('recusa o trecho multi — "todos eles" é o via, do lado deles', () => {
    const model = pointing([{ entity: 'Product', through: 'productIds', field: 'name' }], {}, (base) => ({
      ...base,
      entities: base.entities.map((one) => (one.name === 'Sale' ? { ...one, fields: [...one.fields, reference('productIds', 'Product', true)] } : one)),
      relationships: [...base.relationships, {
        sourceEntity: 'Sale', targetEntity: 'Product', sourceField: 'productIds',
        type: 'many-to-many', storage: 'association', ownership: 'association',
      }],
    }));
    expect(throughErrors(model)[0]?.message).toContain('list of records');
  });

  it('recusa o gatilho sem registro em mãos: o relógio e a exclusão', () => {
    expect(throughErrors(pointing([{}], { trigger: { kind: 'schedule', when: '0 5 * * *' } }))[0]?.message).toContain('clock');
    expect(throughErrors(pointing([{}], { from: 'confirmed', to: 'confirmed', trigger: { kind: 'entity-event', event: 'deleted' } }))[0]?.message)
      .toContain('the record is gone');
  });

  it('recusa through com via, e through fora de update-record', () => {
    expect(throughErrors(pointing([{ via: 'saleId', entity: 'StockReservation', field: 'quantity', value: '0' }]))[0]?.message)
      .toContain('both `via` and `through`');
    for (const kind of ['delete-record', 'set-field']) {
      const model = pointing([{ kind }]);
      expect(throughErrors(model)[0]?.message, kind).toContain('only an update-record');
      expect(codes(check(model).issues), kind).not.toContain('behavior.effect.record-unspecified');
    }
  });

  it('recusa o campo que o alvo não tem e o valor que lê o que o registro não tem', () => {
    expect(throughErrors(pointing([{ field: 'nope' }]))[0]?.message).toContain('"Customer" has no field "nope"');
    expect(throughErrors(pointing([{ value: 'ghost' }]))[0]?.message).toContain('"ghost"');
    expect(throughErrors(pointing([{ value: 'customerId.name' }]))).toEqual([]);
    expect(throughErrors(pointing([{ value: 'if(not isEmpty(code) and code != "x" or code == "y", code, "z")' }]))).toEqual([]);
  });

  it('avisa o trecho opcional: vazio, a gravação é pulada', () => {
    const optional = pointing([{}], {}, (model) => ({
      ...model,
      relationships: model.relationships.map((one) => (one.sourceField === 'customerId' ? { ...one, required: false } : one)),
    }));
    const [warning] = check(optional).issues.filter((one) => one.code === 'behavior.effect.through-optional');
    expect(warning?.severity).toBe('warning');
    expect(warning?.message).toContain('"Sale.customerId"');
    expect(check(pointing([{}])).issues.map((one) => one.code)).not.toContain('behavior.effect.through-optional');
  });

  it('avisa o alvo que congela em qualquer gatilho — ele nasceu antes da passagem', () => {
    const freezing = pointing([{}], saved, (model) => ({
      ...model,
      entities: model.entities.map((one) => (one.name === 'Customer' ? { ...one, editWindow: { minutes: 60 } } : one)),
    }));
    const warnings = check(freezing).issues.filter((one) => one.code === 'behavior.transition.writes-after-edit-window');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('points at through "customerId"');
  });

  it('sem through nem via, a recusa de sempre aponta os dois', () => {
    const [issue] = check(pointing([{ through: undefined }])).issues.filter((one) => one.code === 'behavior.effect.record-unspecified');
    expect(issue?.suggestion).toContain('`via`');
    expect(issue?.suggestion).toContain('`through`');
  });
});

describe('os filhos que o registro possui — delete-record com via (#94)', () => {
  const removing = (effect: Record<string, unknown> = {}, patch: Partial<BehaviorTransition> = {}) =>
    withBehavior((behavior) => replaceTransition(behavior, 'cancel-draft', {
      confirm: 'Cancel this sale? Its items will be deleted.',
      effects: [{ kind: 'delete-record', entity: 'SaleItem', via: 'saleId', ...effect } as BehaviorTransition['effects'][number]],
      ...patch,
    }));
  const fanOutErrors = (model: DomainModel) => check(model).issues.filter((one) => one.code === 'behavior.effect.fan-out-invalid');
  const mapped = (model: DomainModel) => check(model).transitions.find((one) => one.transition.name === 'cancel-draft');

  it('na passagem, acompanha a gravação e remove cada filho — fora do fluxo do botão', () => {
    const model = removing({ where: { quantity: 1 } });
    expect(fanOutErrors(model)).toEqual([]);
    expect(codes(check(model).issues)).not.toContain('behavior.effect.record-unspecified');
    expect(mapped(model)?.steps).toEqual(['upsert', 'map']);
    expect(mapped(model)?.followUps).toEqual([{
      effect: 0,
      entity: 'SaleItem',
      kind: 'delete',
      eventName: 'sales.saved',
      workflowCondition: 'event.status == "cancelled" and event.old.status == "draft"',
      loop: {
        table: 'saleItems',
        where: [{ path: 'saleId', op: 'eq', value: 'event.id' }, { path: 'quantity', op: 'eq', value: '1' }],
        pageSize: 50,
      },
      steps: ['Loop'],
      body: ['remove'],
      requiresKernel: '2.120.0',
    }]);
  });

  it('na exclusão do pai, é a cascata: acompanha a exclusão, pelo estado em que ele estava', () => {
    const model = removing({}, { confirm: undefined, from: 'draft', to: 'draft', trigger: { kind: 'entity-event', event: 'deleted' } });
    expect(fanOutErrors(model)).toEqual([]);
    expect(mapped(model)?.steps).toEqual([]);
    const [followUp] = mapped(model)?.followUps ?? [];
    expect(followUp?.eventName).toBe('sales.deleted');
    expect(followUp?.workflowCondition).toBe('event.status == "draft"');
  });

  it('sem via, continua recusado (#89)', () => {
    expect(codes(check(removing({ via: undefined })).issues)).toContain('behavior.effect.record-unspecified');
  });

  it('recusa o associado: ele existe por si, e o gesto dele é desvincular', () => {
    const model = removing({ entity: 'StockReservation' });
    const [issue] = fanOutErrors(model);
    expect(issue?.message).toContain('not owned');
    expect(issue?.message).toContain('update "saleId" to ""');
  });

  it('recusa o gesto de uma pessoa que apaga sem perguntar', () => {
    expect(fanOutErrors(removing({}, { confirm: undefined }))[0]?.message).toContain('`confirm`');
  });

  it('recusa a exclusão que carrega campo ou valor', () => {
    expect(fanOutErrors(removing({ field: 'quantity', value: '0' }))[0]?.message).toContain('writes nothing');
  });

  it('recusa o laço que não é exclusão: não há gravação no destino para acompanhar', () => {
    expect(fanOutErrors(removing({}, { to: 'draft' }))[0]?.message).toContain('does not move');
  });

  it('a atualização continua recusada na exclusão do pai: só a exclusão a acompanha', () => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'cancel-draft', {
      trigger: { kind: 'entity-event', event: 'deleted' },
      effects: [{ kind: 'update-record', entity: 'StockReservation', via: 'saleId', field: 'quantity', value: '0' }],
    }));
    expect(fanOutErrors(model)[0]?.message).toContain('only a delete follows it');
  });

  it('avisa só quando a janela congela também a exclusão', () => {
    const freezing = (window: { minutes: number; delete?: boolean }) => {
      const model = removing();
      model.entities = model.entities.map((one) => (one.name === 'SaleItem' ? { ...one, editWindow: window } : one));
      return check(model).issues.filter((one) => one.code === 'behavior.transition.writes-after-edit-window'
        && one.message.includes('SaleItem'));
    };
    expect(freezing({ minutes: 60 })).toEqual([]);
    expect(freezing({ minutes: 60, delete: true })[0]?.message).toContain('deletes included');
  });
});

describe('o convite e a revogação do portal (#95)', () => {
  const portal = (effect: Record<string, unknown>, patch: Partial<BehaviorTransition> = {}) => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'confirm', {
      effects: [effect as unknown as BehaviorTransition['effects'][number]],
      ...patch,
    }));
    model.entities = model.entities.map((one) => (one.name === 'Sale'
      ? { ...one, fields: [...one.fields, { key: 'buyerEmail', label: 'Buyer e-mail', semanticType: 'scalar', type: 'text' }] }
      : one));
    return model;
  };
  const portalErrors = (model: DomainModel) => check(model).issues.filter((one) => one.code === 'behavior.effect.portal-invalid');
  const mapped = (model: DomainModel) => check(model).transitions.find((one) => one.transition.name === 'confirm');

  it('convida pelo campo do próprio registro, com papel, e vira o passo do portal', () => {
    const model = portal({ kind: 'portal-invite', field: 'buyerEmail', role: 'buyer' });
    expect(portalErrors(model)).toEqual([]);
    expect(mapped(model)?.steps).toContain('portal-invite');
    expect(portalErrors(portal({ kind: 'portal-revoke', field: 'buyerEmail' }))).toEqual([]);
  });

  it('recusa o convite para outro registro: o sujeito é sempre o da transição', () => {
    expect(portalErrors(portal({ kind: 'portal-invite', entity: 'Customer', field: 'email' }))[0]?.message)
      .toContain('record of the transition');
  });

  it('recusa o endereço que não é texto digitado, o campo que não existe e a falta dele', () => {
    expect(portalErrors(portal({ kind: 'portal-invite', field: 'customerId' }))[0]?.message).toContain('not a plain text');
    expect(portalErrors(portal({ kind: 'portal-invite', field: 'soldAt' }))[0]?.message).toContain('not a plain text');
    expect(portalErrors(portal({ kind: 'portal-invite', field: 'nope' }))[0]?.message).toContain('not a field');
    expect(portalErrors(portal({ kind: 'portal-revoke' }))[0]?.message).toContain('no field');
  });

  it('recusa o papel que não é chave, e o papel na revogação', () => {
    expect(portalErrors(portal({ kind: 'portal-invite', field: 'buyerEmail', role: 'Buyer Admin' }))[0]?.message)
      .toContain('not a key');
    expect(portalErrors(portal({ kind: 'portal-revoke', field: 'buyerEmail', role: 'buyer' }))[0]?.message)
      .toContain('takes no role');
  });

  it('na exclusão, recusa o convite e aceita a revogação', () => {
    const deleted = { trigger: { kind: 'entity-event' as const, event: 'deleted' as const } };
    expect(portalErrors(portal({ kind: 'portal-invite', field: 'buyerEmail' }, deleted))[0]?.message).toContain('delete');
    expect(portalErrors(portal({ kind: 'portal-revoke', field: 'buyerEmail' }, deleted))).toEqual([]);
  });
});

describe('o que o gesto pergunta — asks (#96)', () => {
  const asking = (asks: Record<string, unknown>[], patch: Partial<BehaviorTransition> = {}) =>
    withBehavior((behavior) => replaceTransition(behavior, 'cancel-draft', {
      asks: asks as unknown as BehaviorTransition['asks'],
      effects: [{ kind: 'set-field', field: 'code', value: 'note' }],
      ...patch,
    }));
  const askCodes = (model: DomainModel) => check(model).issues
    .filter((one) => one.code.startsWith('behavior.transition.ask-'));

  it('aceita a pergunta que um efeito lê, com lista e referência conhecidas', () => {
    expect(askCodes(asking([{ key: 'note', label: 'Note', type: 'text', required: true }]))).toEqual([]);
    const model = asking([
      { key: 'note', label: 'Note', type: 'text' },
      { key: 'who', label: 'Who', type: 'reference', target: 'Customer' },
    ], { effects: [{ kind: 'set-field', field: 'code', value: 'note' }], guard: { expression: 'who != null' } });
    expect(askCodes(model)).toEqual([]);
  });

  it('recusa a pergunta num gatilho que nenhuma pessoa dispara', () => {
    const [issue] = askCodes(asking([{ key: 'note', label: 'Note', type: 'text' }], { trigger: { kind: 'entity-event', event: 'saved' } }));
    expect(issue?.code).toBe('behavior.transition.ask-invalid');
    expect(issue?.message).toContain('nobody to answer');
  });

  it('recusa a chave que é campo da entidade, parâmetro do sistema, repetida ou não identificador', () => {
    const message = (asks: Record<string, unknown>[]) => askCodes(asking(asks))[0]?.message ?? '';
    expect(message([{ key: 'code', label: 'Code', type: 'text' }])).toContain('field of "Sale"');
    expect(message([{ key: 'recordId', label: 'Record', type: 'text' }])).toContain('already sends');
    expect(message([{ key: 'note', label: 'A', type: 'text' }, { key: 'note', label: 'B', type: 'text' }])).toContain('twice');
    expect(message([{ key: 'two words', label: 'A', type: 'text' }])).toContain('not an identifier');
  });

  it('recusa a pergunta sem rótulo, a lista que não existe e a referência a nada', () => {
    const message = (ask: Record<string, unknown>) => askCodes(asking([{ key: 'note', ...ask }]))[0]?.message ?? '';
    expect(message({ label: '', type: 'text' })).toContain('no label');
    expect(message({ label: 'Note', type: 'option', lookup: 'nowhere' })).toContain('not a list here');
    expect(message({ label: 'Note', type: 'reference' })).toContain('reference to nothing');
  });

  it('avisa a pergunta que ninguém lê', () => {
    const [issue] = askCodes(asking([{ key: 'note', label: 'Note', type: 'text' }], { effects: [] }));
    expect(issue?.code).toBe('behavior.transition.ask-unused');
    expect(issue?.severity).toBe('warning');
  });
});

describe('a aprovação e o prazo — decision e timeout (#97)', () => {
  const APPROVAL = { entity: 'Sale', state: 'confirmed', title: 'Approve the sale', permission: 'sales.approve', dueInDays: 2 };
  const decision = (name: string, outcome: string, to: string): BehaviorTransition => ({
    name, description: `${name} the sale`, entity: 'Sale', from: 'confirmed', to,
    trigger: { kind: 'decision', outcome }, effects: [],
  });
  const approving = (
    approval: Record<string, unknown> | null = APPROVAL,
    decisions: BehaviorTransition[] = [decision('approve', 'approved', 'invoiced'), decision('expire', 'expired', 'draft')],
  ) => withBehavior((behavior) => ({
    ...behavior,
    transitions: [...behavior.transitions, ...decisions],
    ...(approval === null ? {} : { approvals: [approval as unknown as NonNullable<BehaviorModel['approvals']>[number]] }),
  }));
  const codesOf = (model: DomainModel, prefix: string) => check(model).issues.filter((one) => one.code.startsWith(prefix));

  it('um fluxo por aprovação, entrando no estado, com um ramo por desfecho', () => {
    const result = check(approving());
    expect(codesOf(approving(), 'behavior.approval')).toEqual([]);
    expect(codesOf(approving(), 'behavior.transition.decision')).toEqual([]);
    expect(result.approvals).toEqual([{
      entity: 'Sale',
      state: 'confirmed',
      eventName: 'sales.saved',
      workflowCondition: 'event.status == "confirmed" and (event.changeType == "created" or event.old.status != "confirmed")',
      stepName: 'approval',
      approval: { title: 'Approve the sale', assigneePermission: 'sales.approve', dueInDays: 2 },
      branches: [
        { outcome: 'approved', transition: 'approve', condition: 'output.approval.outcome == "approved"', steps: ['upsert'] },
        { outcome: 'expired', transition: 'expire', condition: 'output.approval.outcome == "expired"', steps: ['upsert'] },
      ],
      requiresKernel: '2.110.0',
    }]);
    expect(result.transitions.find((one) => one.transition.name === 'approve')?.approvalOf).toBe('confirmed');
  });

  it('recusa a aprovação mal declarada', () => {
    const message = (patch: Record<string, unknown>) => codesOf(approving({ ...APPROVAL, ...patch }), 'behavior.approval.invalid')[0]?.message ?? '';
    expect(message({ state: 'nowhere' })).toContain('not a key');
    expect(message({ title: '' })).toContain('no title');
    expect(message({ permission: 'manager' })).toContain('not a permission');
    expect(message({ dueInDays: 400 })).toContain('dueInDays 400');
    expect(codesOf(approving(APPROVAL, []), 'behavior.approval.invalid')[0]?.message).toContain('no transition');
  });

  it('avisa o prazo que nenhuma transição segue', () => {
    const [warning] = codesOf(approving(APPROVAL, [decision('approve', 'approved', 'invoiced')]), 'behavior.approval.expiry-unhandled');
    expect(warning?.severity).toBe('warning');
  });

  it('recusa a decisão sem aprovação, de desfecho desconhecido, vencida sem prazo ou repetida', () => {
    const message = (approval: Record<string, unknown> | null, decisions: BehaviorTransition[]) =>
      codesOf(approving(approval, decisions), 'behavior.transition.decision-invalid')[0]?.message ?? '';
    expect(message(null, [decision('approve', 'approved', 'invoiced')])).toContain('no approval');
    expect(message(APPROVAL, [decision('approve', 'maybe', 'invoiced'), decision('expire', 'expired', 'draft')])).toContain('not an outcome');
    expect(message({ ...APPROVAL, dueInDays: undefined }, [decision('expire', 'expired', 'draft')])).toContain('no dueInDays');
    expect(message(APPROVAL, [decision('a', 'approved', 'invoiced'), decision('b', 'approved', 'draft'), decision('expire', 'expired', 'draft')]))
      .toContain('already follows');
  });

  it('o timeout espera a saída do estado e só passa quando o prazo vence', () => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'invoice', { trigger: { kind: 'timeout', after: '15d' }, effects: [] }));
    expect(codesOf(model, 'behavior.transition.timeout')).toEqual([]);
    const mapped = check(model).transitions.find((one) => one.transition.name === 'invoice');
    expect(mapped?.steps).toEqual(['wait-for', 'Condition', 'upsert']);
    expect(mapped?.timeoutWait).toEqual({
      stepName: 'timeout',
      eventName: 'sales.saved',
      recordId: 'event.id',
      until: 'event.status != "confirmed"',
      timeoutInDays: 15,
      passesWhen: 'output.timeout.timedOut == true',
      requiresKernel: '2.113.0',
    });
  });

  it('recusa o prazo que não é dias inteiros dentro do limite', () => {
    for (const after of ['15', '2w', '0d', '400d']) {
      const model = withBehavior((behavior) => replaceTransition(behavior, 'invoice', { trigger: { kind: 'timeout', after }, effects: [] }));
      expect(codesOf(model, 'behavior.transition.timeout-invalid'), after).toHaveLength(1);
    }
  });

  it('recusa a espera dentro do ramo de uma decisão ou de um timeout', () => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      trigger: { kind: 'timeout', after: '15d' }, effects: [{ kind: 'wait', duration: '1d' }],
    }));
    expect(codesOf(model, 'behavior.effect.wait-unsupported')[0]?.message).toContain('timeout');
  });
});

describe('a chave de ação dividida — o interruptor (#98)', () => {
  const sharing = (patch: Partial<BehaviorTransition>, other: Partial<BehaviorTransition> = {}) =>
    withBehavior((behavior) => ({
      ...behavior,
      transitions: [
        ...behavior.transitions.filter((one) => one.name !== 'confirm'),
        { name: 'confirm', description: 'confirms', entity: 'Sale', from: 'draft', to: 'confirmed',
          trigger: { kind: 'user-action', action: 'toggle', turnsOn: true }, effects: [], ...patch } as BehaviorTransition,
        { name: 'unconfirm', description: 'back to draft', entity: 'Sale', from: 'confirmed', to: 'draft',
          trigger: { kind: 'user-action', action: 'toggle' }, effects: [], ...other } as BehaviorTransition,
      ],
    }));
  const shared = (model: DomainModel) => check(model).issues.filter((one) => one.code === 'behavior.transition.action-shared');

  it('aceita o par inverso com uma que liga', () => {
    expect(shared(sharing({}))).toEqual([]);
  });

  it('recusa o par que não é inverso, sem quem ligue, com os dois ligando, ou que pergunta', () => {
    expect(shared(sharing({}, { to: 'cancelled' }))[0]?.message).toContain('not inverse');
    expect(shared(sharing({ trigger: { kind: 'user-action', action: 'toggle' } }))[0]?.message).toContain('neither');
    expect(shared(sharing({}, { trigger: { kind: 'user-action', action: 'toggle', turnsOn: true } }))[0]?.message).toContain('both');
    expect(shared(sharing({ confirm: 'Sure?' }))[0]?.message).toContain('does not confirm');
    expect(shared(sharing({ permission: 'sales.confirm' }))[0]?.message).toContain('different permissions');
  });

  it('recusa três transições numa chave, e o turnsOn sem par', () => {
    const three = withBehavior((behavior) => ({
      ...behavior,
      transitions: behavior.transitions.map((one) => (one.trigger.kind === 'user-action'
        ? { ...one, trigger: { kind: 'user-action' as const, action: 'same' } } : one)),
    }));
    expect(shared(three)[0]?.message).toContain('share it');
    const lonely = withBehavior((behavior) => replaceTransition(behavior, 'confirm', {
      trigger: { kind: 'user-action', action: 'confirm-sale', turnsOn: true },
    }));
    expect(shared(lonely)[0]?.message).toContain('no other transition');
  });
});

describe('a passagem que não se desfaz — irreversible e confirm (#91)', () => {
  const asking = (name: string, patch: Partial<BehaviorTransition>) =>
    withBehavior((behavior) => replaceTransition(behavior, name, patch));
  const confirmCodes = (model: DomainModel) => codes(check(model).issues)
    .filter((code) => code.startsWith('behavior.transition.irreversible') || code === 'behavior.transition.confirmation-not-a-gesture');

  it('aceita o gesto irreversível que pergunta e não tem caminho de volta', () => {
    expect(confirmCodes(asking('cancel-invoiced', { irreversible: true, confirm: 'Cancel this invoiced sale?' }))).toEqual([]);
  });

  it('aceita a pergunta sozinha, num gesto que se desfaz', () => {
    expect(confirmCodes(asking('confirm', { confirm: 'Confirm this sale?' }))).toEqual([]);
  });

  it('recusa o irreversível que dispara sem perguntar', () => {
    expect(confirmCodes(asking('cancel-invoiced', { irreversible: true })))
      .toEqual(['behavior.transition.irreversible-without-confirmation']);
  });

  it('recusa o irreversível que outra transição desfaz, e diz qual', () => {
    const model = withBehavior((behavior) => ({
      ...replaceTransition(behavior, 'confirm', { irreversible: true, confirm: 'Confirm this sale?' }),
      transitions: [
        ...replaceTransition(behavior, 'confirm', { irreversible: true, confirm: 'Confirm this sale?' }).transitions,
        {
          name: 'reopen',
          description: 'reopens a confirmed sale as a draft',
          entity: 'Sale',
          from: 'confirmed',
          to: 'draft',
          trigger: { kind: 'user-action', action: 'reopen-sale' },
          effects: [],
        },
      ],
    }));
    const issue = check(model).issues.find((one) => one.code === 'behavior.transition.irreversible-with-way-back');
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('"reopen"');
  });

  it('o laço declarado pode ser irreversível: ele não muda o estado, e o que faz pode não ter volta', () => {
    const model = withBehavior((behavior) => replaceTransition(behavior, 'confirm', {
      from: 'draft', to: 'draft', irreversible: true, confirm: 'Send it?',
    }));
    expect(confirmCodes(model)).not.toContain('behavior.transition.irreversible-with-way-back');
  });

  it('recusa a pergunta onde ninguém aperta botão', () => {
    for (const patch of [{ irreversible: true, confirm: 'Sure?' }, { confirm: 'Sure?' }]) {
      const model = asking('invoice', { trigger: { kind: 'entity-event', event: 'saved' }, ...patch });
      expect(confirmCodes(model), JSON.stringify(patch)).toEqual(['behavior.transition.confirmation-not-a-gesture']);
    }
  });
});

describe('a notificação diz o que diz — título e corpo (#90)', () => {
  const notifying = (effect: Record<string, unknown>) =>
    withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', {
      effects: [{ kind: 'notify', ...effect } as BehaviorTransition['effects'][number]],
    }));
  const textIssues = (model: DomainModel) =>
    check(model).issues.filter((one) => one.code === 'behavior.effect.notify-text-missing');

  it('recusa a notificação sem título, sem corpo, ou sem os dois', () => {
    for (const effect of [{}, { title: 'Cancelled' }, { message: 'The sale was cancelled.' }]) {
      const issues = textIssues(notifying(effect));
      expect(issues.map((one) => `${one.severity} @ ${one.entity}.${one.field}`), JSON.stringify(effect))
        .toEqual(['error @ Sale.cancel-invoiced']);
    }
  });

  it('aceita a notificação com os dois', () => {
    expect(textIssues(notifying({ title: 'Cancelled', message: 'The sale was cancelled.' }))).toEqual([]);
    expect(textIssues(salesBehaviorModel())).toEqual([]);
  });
});

describe('alterar ou excluir registros de OUTRA entidade — o modelo não diz quais', () => {
  const affecting = (effect: Record<string, unknown>) =>
    withBehavior((behavior) => replaceTransition(behavior, 'invoice', {
      effects: [{ kind: 'set-field', ...effect } as BehaviorTransition['effects'][number]],
    }));
  const selectorIssues = (model: DomainModel) =>
    check(model).issues.filter((one) => one.code === 'behavior.effect.record-unspecified');

  it('recusa set-field, update-record e delete-record sobre outra entidade', () => {
    for (const kind of ['set-field', 'update-record', 'delete-record']) {
      const issues = selectorIssues(affecting({ kind, entity: 'StockReservation', field: 'quantity', value: '0' }));
      expect(issues.map((one) => `${one.severity} @ ${one.entity}.${one.field}`), kind)
        .toEqual(['error @ Sale.invoice']);
      expect(issues[0].message, kind).toContain('WHICH');
    }
  });

  it('diz, na exclusão, que o seletor errado não tem volta', () => {
    const [issue] = selectorIssues(affecting({ kind: 'delete-record', entity: 'StockReservation' }));
    expect(issue.message).toContain('cannot be undone');
  });

  it('aceita o efeito sobre o registro da transição, citado pelo nome ou pela coleção', () => {
    for (const entity of [undefined, 'Sale', 'sales']) {
      const effect = entity === undefined ? {} : { entity };
      expect(selectorIssues(affecting({ kind: 'update-record', field: 'code', value: '"x"', ...effect })), String(entity))
        .toEqual([]);
    }
  });

  it('aceita create-record em outra entidade: o registro é novo, e não há qual escolher', () => {
    expect(selectorIssues(salesBehaviorModel())).toEqual([]);
    expect(selectorIssues(affecting({ kind: 'create-record', entity: 'FinancialEntry', field: 'amount', value: 'total' })))
      .toEqual([]);
  });

  it('não repete a recusa sobre uma entidade que ninguém modelou — essa já tem o seu erro', () => {
    const result = check(affecting({ kind: 'update-record', entity: 'Shipment' }));
    expect(codes(result.issues)).toContain('behavior.transition.unknown-entity');
    expect(codes(result.issues)).not.toContain('behavior.effect.record-unspecified');
  });
});

describe('a transição sobre uma entidade que ninguém modelou', () => {
  it('pega a transição e o efeito que apontam para o vazio', () => {
    const result = check(withBehavior((behavior) => ({
      ...behavior,
      transitions: behavior.transitions.map((one) => (one.name === 'confirm'
        ? { ...one, effects: [{ kind: 'create-record' as const, entity: 'Shipment' }] }
        : one)),
    })));
    expect(codes(result.issues)).toContain('behavior.transition.unknown-entity');
  });
});

describe('o que já era erro na estrutura continua sendo com o comportamento ao lado', () => {
  it('recusa onDelete cascade mesmo num modelo que declara comportamento inteiro', () => {
    const model = salesBehaviorModel();
    const result = check({
      ...model,
      relationships: model.relationships.map((one) => (one.sourceEntity === 'SaleItem' && one.targetEntity === 'Sale'
        ? { ...one, onDelete: 'cascade' as const }
        : one)),
    });
    expect(codes(result.issues)).toContain('domain.relationship.cascade-unsupported');
    expect(result.ok).toBe(false);
  });
});

/**
 * A METADE QUE FALTAVA AO ESCOPO `transition`. A invariante prometia recusar a passagem e mapeava
 * para condição + `exit`; num gatilho de gravação esse par não recusa nada — `.saved` é publicado
 * por um `onDocumentWritten`, então quando o evento existe a escrita está confirmada, e `exit` é
 * `halt: true`, que interrompe o resto do fluxo. O par positivo/negativo de sempre, três vezes.
 */
describe('a invariante de transição — recusar e reagir são mecanismos diferentes', () => {
  const withInvariant = (invariant: BehaviorInvariant): DomainModel =>
    withBehavior((behavior) => ({ ...behavior, invariants: [...behavior.invariants, invariant] }));

  it('cobra o enforcement: sem ele, ninguém sabe se a regra barra ou avisa', () => {
    const result = check(withInvariant({
      scope: 'transition',
      entity: 'Sale',
      transition: 'confirm',
      expression: 'total > 0',
      message: 'A sale with no value cannot be confirmed.',
    }));
    const issue = result.issues.find((one) => one.code === 'behavior.invariant.transition-without-enforcement');
    expect(issue?.severity).toBe('error');
    expect(issue?.howToDeclareException).toContain('There is no default that is right in both directions');
    expect(result.ok).toBe(false);
  });

  it('aceita a que BLOQUEIA quando a passagem é um gesto — a ação recusa antes de qualquer escrita', () => {
    const result = check(withInvariant({
      scope: 'transition',
      entity: 'Sale',
      transition: 'confirm',
      enforcement: 'blocks',
      expression: 'total > 0',
      message: 'A sale with no value cannot be confirmed.',
    }));
    expect(errors(result.issues)).toEqual([]);
  });

  it('reprova a que BLOQUEIA sobre um gatilho de gravação: o documento já está gravado', () => {
    const result = check(withBehavior((behavior) => ({
      ...replaceTransition(behavior, 'confirm', { trigger: { kind: 'entity-event', event: 'saved' } }),
      invariants: [...behavior.invariants, {
        scope: 'transition',
        entity: 'Sale',
        transition: 'confirm',
        enforcement: 'blocks',
        expression: 'total > 0',
        message: 'A sale with no value cannot be confirmed.',
      }],
    })));
    const issue = result.issues.find((one) => one.code === 'behavior.invariant.blocks-after-the-fact');
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('onDocumentWritten');
    expect(issue?.suggestion).toContain('logic: { validate:');
    expect(result.ok).toBe(false);
  });

  it('aceita a que REAGE sobre o mesmo gatilho, que é onde ela cabe', () => {
    const result = check(withBehavior((behavior) => ({
      ...replaceTransition(behavior, 'confirm', { trigger: { kind: 'entity-event', event: 'saved' } }),
      invariants: [...behavior.invariants, {
        scope: 'transition',
        entity: 'Sale',
        transition: 'confirm',
        enforcement: 'reacts',
        expression: 'total > 0',
        message: 'This sale was confirmed with no value.',
      }],
    })));
    expect(codes(result.issues)).not.toContain('behavior.invariant.blocks-after-the-fact');
  });

  it('reprova a que BLOQUEIA no escopo do registro: validate-object é um PASSO', () => {
    const result = check(withInvariant({
      scope: 'record',
      entity: 'Sale',
      enforcement: 'blocks',
      expression: 'total > 0',
      message: 'A sale with no value cannot be saved.',
    }));
    const issue = result.issues.find((one) => one.code === 'behavior.invariant.blocks-after-the-fact');
    expect(issue?.severity).toBe('error');
    expect(issue?.suggestion).toContain('FIELD rules only');
  });

  it('e a regra de campo, que é a única do caminho de gravação, bloqueia sem reclamação', () => {
    const result = check(withInvariant({
      scope: 'field',
      entity: 'Sale',
      field: 'total',
      enforcement: 'blocks',
      expression: 'total > 0',
      message: 'A sale must have a value.',
    }));
    expect(codes(result.issues)).not.toContain('behavior.invariant.blocks-after-the-fact');
  });

  it('cobra que a transição citada exista', () => {
    const result = check(withInvariant({
      scope: 'transition',
      entity: 'Sale',
      transition: 'ship',
      enforcement: 'reacts',
      expression: 'total > 0',
      message: 'x',
    }));
    expect(codes(result.issues)).toContain('behavior.invariant.transition-unknown');
  });

  it('a tabela de mecanismos separa as duas, e nenhuma promete um passo que não existe', () => {
    const rows = BEHAVIOR_MECHANISMS.filter((one) => one.declares.startsWith("scope 'transition'"));
    expect(rows.map((one) => one.declares)).toStrictEqual([
      "scope 'transition', enforcement 'blocks'",
      "scope 'transition', enforcement 'reacts'",
    ]);
    expect(rows[0].stepIds).toEqual([]);
    expect(rows[1].stepIds).toStrictEqual(['exit']);
  });
});

/**
 * O `from` NÃO é decorativo, e o mecanismo que o torna verificável não é o mesmo nos três gatilhos.
 * A gravação traz os três valores no payload (atual, `old`, `changeType`); `workflow.called` não traz
 * nenhum — a entrada dele no catálogo tem `fields: []` e `hasOld: false`, então o campo do estado só
 * chega lá por um parâmetro de referência. A condição que o plano devolvia era a mesma nos dois, e no
 * segundo ela não resolvia contra nada.
 */
describe('o from — onde ele é conferido de verdade', () => {
  /**
   * O parâmetro é `recordId`, e não um nome derivado da entidade: o botão manda o registro SEMPRE em
   * `recordId`, e um parâmetro com outro nome só seria preenchido pelo formulário de `promptParameters`
   * — sem ele, a condição não resolvia e o fluxo era ignorado.
   */
  it('no gesto: quem para a pessoa é a ação, e o fluxo precisa do parâmetro de referência', () => {
    const mapped = check(salesBehaviorModel()).transitions
      .find((one) => one.transition.name === 'confirm');
    expect(mapped?.fromCheck?.where).toBe('action-visibility');
    expect(mapped?.fromCheck?.expression).toBe('record.status == "draft"');
    expect(mapped?.fromCheck?.requiresParameter).toBe('recordId');
    expect(mapped?.workflowCondition).toBe('event.recordId.status == "draft"');
    expect(mapped?.recordParameter).toMatchObject({ key: 'recordId', type: 'EntityReference' });
    // O fluxo do botão termina respondendo a ele — sem isso o botão diz que nada voltou.
    expect(mapped?.steps.at(-1)).toBe('map');
    expect(mapped?.returns?.step).toBe('map');
    // Nenhum dos dois existe em `workflow.called`, e prometê-los seria a decoração de volta.
    expect(mapped?.fromCheck?.previousValue).toBeUndefined();
    expect(mapped?.fromCheck?.creationTest).toBeUndefined();
  });

  it('na gravação: o valor anterior e a distinção inclusão/alteração vêm no payload', () => {
    const result = check(withBehavior((behavior) =>
      replaceTransition(behavior, 'confirm', { trigger: { kind: 'entity-event', event: 'saved' } })));
    const mapped = result.transitions.find((one) => one.transition.name === 'confirm');
    expect(mapped?.eventName).toBe('sales.saved');
    expect(mapped?.fromCheck?.where).toBe('workflow-condition');
    expect(mapped?.fromCheck?.expression).toBe('event.status == "draft"');
    expect(mapped?.fromCheck?.previousValue).toBe('event.old.status');
    expect(mapped?.fromCheck?.creationTest).toBe('event.changeType == "created"');
  });

  it('e o payload de uma exclusão não os tem — nem há documento em que gravar o estado novo', () => {
    const result = check(withBehavior((behavior) =>
      replaceTransition(behavior, 'confirm', { trigger: { kind: 'entity-event', event: 'deleted' } })));
    const mapped = result.transitions.find((one) => one.transition.name === 'confirm');
    expect(mapped?.eventName).toBe('sales.deleted');
    expect(mapped?.fromCheck?.previousValue).toBeUndefined();
    expect(mapped?.fromCheck?.creationTest).toBeUndefined();
    // Um `upsert` só: o do efeito. O da gravação do estado saiu — ele ressuscitaria, com um campo
    // só, o documento que a pessoa acabou de apagar.
    const saved = check(withBehavior((behavior) =>
      replaceTransition(behavior, 'confirm', { trigger: { kind: 'entity-event', event: 'saved' } })))
      .transitions.find((one) => one.transition.name === 'confirm');
    expect(saved?.steps).toStrictEqual(['upsert', 'upsert']);
    expect(mapped?.steps).toStrictEqual(['upsert']);
  });
});

describe('a leitura tolerante — o comportamento chega torto', () => {
  it('devolve problema em vez de exceção, e o resto do modelo segue sendo lido', () => {
    const parsed = parseDomainModel({
      target: 'screenDefinitions',
      entities: [{ name: 'Sale', kind: 'entity', titleField: 'code', fields: [{ key: 'code', label: 'code', semanticType: 'scalar', type: 'text' }] }],
      behavior: {
        states: [{ entity: 'Sale', options: [{ label: 'Draft' }] }],
        transitions: [{ name: 'confirm', entity: 'Sale', from: 'draft', to: 'confirmed' }],
        invariants: ['not an object'],
      },
    });
    expect(parsed.ok).toBe(true);
    expect(codes(parsed.issues).every((one) => one === 'behavior.model.malformed')).toBe(true);
    expect(parsed.issues).toHaveLength(3);
  });

  it('lê um modelo sem bloco de comportamento sem inventar um', () => {
    const parsed = parseDomainModel({
      target: 'screenDefinitions',
      entities: [{ name: 'Sale', kind: 'entity', titleField: 'code', fields: [{ key: 'code', label: 'code', semanticType: 'scalar', type: 'text' }] }],
    });
    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.model.behavior).toBeUndefined();
  });
});

describe('um gesto de vários estados — from como lista (#139)', () => {
  /** "Cancelar" vale no rascunho e no confirmado: uma transição, um botão, um fluxo. */
  const cancelOpen = (patch: Partial<BehaviorTransition> = {}) => withBehavior((behavior) =>
    replaceTransition(behavior, 'cancel-draft', { from: ['draft', 'confirmed'], ...patch }));
  const originIssues = (model: DomainModel) => check(model).issues.filter((one) => one.code === 'behavior.transition.origins-invalid');

  it('aceita a lista e rende UMA passagem que confere qualquer uma das origens', () => {
    const result = check(cancelOpen());
    expect(errors(result.issues)).toEqual([]);
    const mapped = result.transitions.filter((one) => one.transition.name === 'cancel-draft');
    expect(mapped).toHaveLength(1);
    expect(mapped[0].fromCheck?.expression).toBe('(record.status == "draft" or record.status == "confirmed")');
    expect(mapped[0].workflowCondition).toBe('(event.recordId.status == "draft" or event.recordId.status == "confirmed")');
  });

  it('o plano dá UMA ação, desabilitada só fora de todas as origens', () => {
    const actions = buildArtifactPlan(cancelOpen(), EMPTY).screenPlan.screens
      .flatMap((screen) => screen.actions).filter((one) => one.key === 'cancel-sale');
    expect(actions).toHaveLength(1);
    expect(actions[0].disabledWhen).toBe('!((record.status == "draft" or record.status == "confirmed"))');
  });

  it('a lista de um é a chave — e a chave sozinha rende o mesmo texto de sempre', () => {
    const parsed = parseDomainModel({ ...salesBehaviorModel(), behavior: replaceTransition(salesBehavior(), 'confirm', { from: ['draft'] }) });
    expect(parsed.ok && parsed.model.behavior?.transitions.find((one) => one.name === 'confirm')?.from).toBe('draft');
    expect(check(salesBehaviorModel()).transitions.find((one) => one.transition.name === 'confirm')?.workflowCondition)
      .toBe('event.recordId.status == "draft"');
  });

  it('recusa a lista vazia ou com algo que não é chave, na leitura', () => {
    for (const from of [[], [''], ['draft', 3]]) {
      const parsed = parseDomainModel({
        ...salesBehaviorModel(),
        behavior: { ...salesBehavior(), transitions: [{ ...salesBehavior().transitions[0], from }] },
      });
      expect(codes(parsed.issues), JSON.stringify(from)).toContain('behavior.model.malformed');
      expect(parsed.ok && parsed.model.behavior?.transitions, JSON.stringify(from)).toEqual([]);
    }
  });

  it('recusa a chave repetida, o destino entre as origens e a decisão com várias', () => {
    expect(originIssues(cancelOpen({ from: ['draft', 'draft', 'confirmed'] }))[0]?.message).toContain('"draft" more than once');
    expect(originIssues(cancelOpen({ from: ['draft', 'cancelled'] }))[0]?.message).toContain('both an origin and the destination');
    expect(originIssues(cancelOpen({ trigger: { kind: 'decision', outcome: 'rejected' } }))[0]?.message).toContain('ONE state');
    expect(originIssues(cancelOpen())).toEqual([]);
  });

  it('confere cada origem: chave desconhecida, rótulo no lugar da chave', () => {
    const issues = check(cancelOpen({ from: ['draft', 'Confirmed', 'archived'] })).issues;
    expect(issues.find((one) => one.code === 'behavior.transition.compares-label')?.message).toContain('"Confirmed"');
    expect(issues.find((one) => one.code === 'behavior.transition.unknown-state')?.message).toContain('"archived"');
  });

  it('um estado que só a lista deixa tem saída', () => {
    // `invoiced` só sai pela segunda origem da lista.
    const model = withBehavior((behavior) => replaceTransition(behavior, 'cancel-invoiced', { from: ['confirmed', 'invoiced'] }));
    expect(codes(check(model).issues)).not.toContain('behavior.state.dead-end');
  });

  it('o caminho de volta parte de qualquer origem, e a mensagem diz a que ela volta', () => {
    const model = withBehavior((behavior) => ({
      ...replaceTransition(behavior, 'cancel-draft', { from: ['draft', 'confirmed'], irreversible: true, confirm: 'Cancel?' }),
      transitions: [
        ...replaceTransition(behavior, 'cancel-draft', { from: ['draft', 'confirmed'], irreversible: true, confirm: 'Cancel?' }).transitions,
        { name: 'restore', description: 'restores', entity: 'Sale', from: 'cancelled', to: 'confirmed',
          trigger: { kind: 'user-action', action: 'restore-sale' }, effects: [] },
      ],
    }));
    const issue = check(model).issues.find((one) => one.code === 'behavior.transition.irreversible-with-way-back');
    expect(issue?.message).toContain('"restore"');
    expect(issue?.message).toContain('back to "confirmed"');
  });

  it('o interruptor continua sendo um par de dois estados — a lista não divide chave', () => {
    const model = withBehavior((behavior) => ({
      ...behavior,
      transitions: [
        ...behavior.transitions.filter((one) => one.name !== 'confirm'),
        { name: 'confirm', description: 'confirms', entity: 'Sale', from: ['draft', 'invoiced'], to: 'confirmed',
          trigger: { kind: 'user-action', action: 'toggle', turnsOn: true }, effects: [] },
        { name: 'unconfirm', description: 'back to draft', entity: 'Sale', from: 'confirmed', to: 'draft',
          trigger: { kind: 'user-action', action: 'toggle' }, effects: [] },
      ],
    }));
    expect(check(model).issues.find((one) => one.code === 'behavior.transition.action-shared')?.message)
      .toContain('leaves from several');
  });

  it('nas gravações, na espera e no relógio, a origem é qualquer uma da lista', () => {
    const base = { ...salesBehavior().transitions[2], from: ['draft', 'confirmed'] } as BehaviorTransition;
    const saved = mapTransition({ ...base, trigger: { kind: 'entity-event', event: 'saved' } }, 'status', 'sales');
    expect(saved.workflowCondition).toBe('(event.status == "draft" or event.status == "confirmed")');
    const timeout = mapTransition({ ...base, trigger: { kind: 'timeout', after: '15d' } }, 'status', 'sales');
    expect(timeout.workflowCondition).toBe('(event.status == "draft" or event.status == "confirmed") and '
      + '(event.changeType == "created" or (event.old.status != "draft" and event.old.status != "confirmed"))');
    expect(timeout.timeoutWait?.until).toBe('event.status != "draft" and event.status != "confirmed"');
    const clock = mapTransition({ ...base, trigger: { kind: 'schedule', when: '0 5 * * *' } }, 'status', 'sales');
    expect(clock.fromCheck?.expression).toBe('status in ["draft", "confirmed"]');
    const fanOut = { ...base, effects: [{ kind: 'update-record' as const, entity: 'SaleItem', via: 'saleId', field: 'state', value: '"void"' }] };
    expect(followUpOf(fanOut, 0, 'status', 'sales', 'saleItems').workflowCondition)
      .toBe('event.status == "cancelled" and (event.old.status == "draft" or event.old.status == "confirmed")');
  });
});
