import { describe, expect, it } from 'vitest';
import { applyPlanToCatalog, buildArtifactPlan } from './artifactPlan';
import { buildDomainCatalog } from './catalog';
import type { BehaviorTransition } from './behaviorModel';
import type { DomainEntity, DomainModel } from './domainModel';
import { parseDomainModel } from './domainModel';
import { packageScreenInputs } from './packageScreens';
import { salesBehaviorModel } from './fixtures.test-support';
import { validateDomainModel } from './validateDomainModel';

const EMPTY = buildDomainCatalog([]);

/** O cenário da venda, com a janela posta numa entidade e as transições trocadas quando pedido. */
const frozen = (
  window: unknown,
  entity = 'Sale',
  transitions?: (all: BehaviorTransition[]) => BehaviorTransition[],
): DomainModel => {
  const model = salesBehaviorModel();
  return {
    ...model,
    entities: model.entities.map((one) => (one.name === entity ? { ...one, editWindow: window } as DomainEntity : one)),
    ...(transitions === undefined || model.behavior === undefined
      ? {}
      : { behavior: { ...model.behavior, transitions: transitions(model.behavior.transitions) } }),
  };
};

const codesOf = (model: DomainModel, code: string) =>
  validateDomainModel(model, EMPTY).issues.filter((one) => one.code === code);

describe('a janela de edição no modelo — a forma (#92)', () => {
  it('lê a janela do JSON como ele chega', () => {
    const raw = { ...salesBehaviorModel(), entities: salesBehaviorModel().entities.map((one) => (one.name === 'Sale' ? { ...one, editWindow: { minutes: 60, delete: true } } : one)) };
    const parsed = parseDomainModel(JSON.parse(JSON.stringify(raw)));
    if (!parsed.ok) throw new Error('the model did not parse');
    expect(parsed.model.entities.find((one) => one.name === 'Sale')?.editWindow).toEqual({ minutes: 60, delete: true });
  });

  it('aceita minutos inteiros acima de zero, com ou sem delete', () => {
    expect(codesOf(frozen({ minutes: 1440 }), 'domain.entity.edit-window-invalid')).toEqual([]);
    expect(codesOf(frozen({ minutes: 15, delete: true }), 'domain.entity.edit-window-invalid')).toEqual([]);
  });

  it('recusa o que a regra do Firestore não lê — e o que ela leria fechando o registro desde sempre', () => {
    for (const window of [{ minutes: 0 }, { minutes: 1.5 }, {}, { minutes: 60, delete: 'yes' }, 60]) {
      const issues = codesOf(frozen(window), 'domain.entity.edit-window-invalid');
      expect(issues.map((one) => `${one.severity} @ ${one.entity}`), JSON.stringify(window)).toEqual(['error @ Sale']);
    }
  });

  it('recusa a janela numa lista de opções: não há registro dela para congelar', () => {
    const model: DomainModel = {
      ...salesBehaviorModel(),
      entities: [
        ...salesBehaviorModel().entities,
        { name: 'Channel', kind: 'lookup', collection: 'channels', fields: [], editWindow: { minutes: 60 } },
      ],
    };
    const [issue] = codesOf(model, 'domain.entity.edit-window-invalid');
    expect(issue?.message).toContain('list of options');
  });
});

describe('a transição que ainda move um registro que congela (#92)', () => {
  const warnings = (model: DomainModel) => codesOf(model, 'behavior.transition.writes-after-edit-window');

  it('avisa o gesto que grava o estado de um registro que congela, e não o trata como erro', () => {
    const issues = warnings(frozen({ minutes: 60 }));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((one) => one.severity === 'warning')).toBe(true);
    expect(issues.find((one) => one.field === 'confirm')?.message).toContain('60 minute(s)');
    expect(validateDomainModel(frozen({ minutes: 60 }), EMPTY).ok).toBe(true);
  });

  it('não avisa sem janela, nem a entidade que nenhuma transição move', () => {
    expect(warnings(salesBehaviorModel())).toEqual([]);
    expect(warnings(frozen({ minutes: 60 }, 'Customer'))).toEqual([]);
  });

  it('não avisa a gravação: a gravação que a dispara já passou pela janela', () => {
    const model = frozen({ minutes: 60 }, 'Sale', (all) => all.map((one) => ({
      ...one,
      trigger: { kind: 'entity-event' as const, event: 'saved' as const },
      permission: undefined,
      actor: undefined,
      guard: undefined,
    })));
    expect(warnings(model)).toEqual([]);
  });

  it('o laço declarado sem efeito não grava nada, e não é avisado', () => {
    const model = frozen({ minutes: 60 }, 'Sale', () => [{
      name: 'look', description: 'looks at a sale', entity: 'Sale', from: 'draft', to: 'draft',
      trigger: { kind: 'user-action', action: 'look-sale' }, effects: [],
    }]);
    expect(warnings(model)).toEqual([]);
  });

  it('a exclusão só conta quando a janela também congela excluir', () => {
    const deleting = (window: { minutes: number; delete?: boolean }) => frozen(window, 'Sale', () => [{
      name: 'purge', description: 'removes a draft sale', entity: 'Sale', from: 'draft', to: 'draft',
      trigger: { kind: 'user-action', action: 'purge-sale' }, effects: [{ kind: 'delete-record' }],
    }]);
    expect(warnings(deleting({ minutes: 60 }))).toEqual([]);
    expect(warnings(deleting({ minutes: 60, delete: true }))[0]?.message).toContain('delete');
  });
});

describe('a janela no plano (#92)', () => {
  const packageWith = (window?: { minutes: number; delete?: boolean }) => buildDomainCatalog(packageScreenInputs({
    manifest: { id: 'com.example.sales' },
    screens: [{
      key: 'sales',
      titleSingular: 'Sale',
      titlePlural: 'Sales',
      icon: 'receipt',
      titleFieldKey: 'code',
      fields: [{ key: 'code', label: 'code', type: 'text', required: false, order: 0 }],
      ...(window === undefined ? {} : { editWindow: window }),
    }],
  }));

  it('a tela planejada leva a janela, e rodar de novo não propõe nada', () => {
    const plan = buildArtifactPlan(frozen({ minutes: 60 }), EMPTY);
    expect(plan.screens.find((one) => one.collection === 'sales')?.editWindow).toEqual({ minutes: 60 });
    const again = buildArtifactPlan(frozen({ minutes: 60 }), applyPlanToCatalog(EMPTY, plan));
    expect(again.screens.find((one) => one.collection === 'sales')?.operation).toBe('unchanged');
  });

  /** O catálogo que o plano com esta janela deixaria — só a janela muda entre os dois lados. */
  const installedWith = (window: { minutes: number; delete?: boolean }) =>
    applyPlanToCatalog(EMPTY, buildArtifactPlan(frozen(window), EMPTY));

  it('só a janela mudou, e a tela é uma atualização', () => {
    const plan = buildArtifactPlan(frozen({ minutes: 120 }), installedWith({ minutes: 60 }));
    const sales = plan.screens.find((one) => one.collection === 'sales');
    expect(sales?.fields.every((one) => one.operation === 'unchanged')).toBe(true);
    expect(sales?.operation).toBe('update');
    expect(buildArtifactPlan(frozen({ minutes: 60, delete: true }), installedWith({ minutes: 60 }))
      .screens.find((one) => one.collection === 'sales')?.operation).toBe('update');
  });

  it('o modelo que omite a janela é avisado, e a tela não muda: o plano nunca a remove', () => {
    const plan = buildArtifactPlan(salesBehaviorModel(), installedWith({ minutes: 60, delete: true }));
    const issue = plan.issues.find((one) => one.code === 'domain.plan.removal-soft-block' && one.entity === 'Sale'
      && one.message.includes('editWindow'));
    expect(issue?.severity).toBe('warning');
    expect(plan.screens.find((one) => one.collection === 'sales')?.operation).toBe('unchanged');
  });

  it('a janela de um pacote lido do disco também conta', () => {
    const plan = buildArtifactPlan(salesBehaviorModel(), packageWith({ minutes: 60 }));
    expect(plan.issues.some((one) => one.code === 'domain.plan.removal-soft-block' && one.message.includes('editWindow')))
      .toBe(true);
  });
});
