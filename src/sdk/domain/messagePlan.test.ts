import { describe, expect, it } from 'vitest';
import { applyPlanToCatalog, buildArtifactPlan } from './artifactPlan';
import type { ArtifactPlan } from './artifactPlan';
import { buildDomainCatalog } from './catalog';
import type { DomainModel } from './domainModel';
import { supportModel } from './corpus.test-support';
import { installedScreen, platformField, salesBehaviorModel, salesModel } from './fixtures.test-support';
import { humanizeIdentifier } from './toPlatform';

const EMPTY = buildDomainCatalog([]);
const NS = 'com.example.sales';

const textOf = (plan: ArtifactPlan, key: string): string | undefined =>
  plan.messages?.entries.find((one) => one.key === key)?.text;

/** Todo texto que a pessoa lê, onde quer que o plano o tenha posto. */
const textSlots = (plan: ArtifactPlan): string[] => [
  ...plan.screenInputs.flatMap((screen) => [
    screen.titleSingular,
    screen.titlePlural ?? '',
    ...screen.fields.flatMap((field) => [field.label, field.section ?? '']),
    ...(screen.keys ?? []).map((key) => key.message ?? ''),
  ]),
  ...plan.lookups.flatMap((list) => [list.label, ...(list.options ?? []).map((option) => option.label)]),
  ...plan.screenPlan.screens.flatMap((screen) => screen.sections.map((section) => section.name)),
].filter((one) => one !== '');

describe('o identificador que vira nome legível', () => {
  it('separa as palavras e deixa só a primeira em maiúscula', () => {
    expect(humanizeIdentifier('SchoolClass')).toBe('School class');
    expect(humanizeIdentifier('enrollmentStatuses')).toBe('Enrollment statuses');
    expect(humanizeIdentifier('saleItems')).toBe('Sale items');
    expect(humanizeIdentifier('VATRate')).toBe('VAT rate');
    expect(humanizeIdentifier('Sale')).toBe('Sale');
  });
});

describe('o plano de uma extensão entrega o pacote en e só referências (#90)', () => {
  const plan = buildArtifactPlan(salesBehaviorModel(), EMPTY);

  it('o pacote é do espaço de nomes da extensão, em en', () => {
    expect(plan.ok).toBe(true);
    expect(plan.messages?.namespace).toBe(NS);
    expect(plan.messages?.locale).toBe('en');
  });

  it('nenhum texto que a pessoa lê sobra cru — e toda referência tem a sua linha no pacote', () => {
    const keys = new Set(plan.messages?.entries.map((one) => `@${NS}/${one.key}`));
    for (const slot of textSlots(plan)) {
      expect(slot.startsWith(`@${NS}/`), slot).toBe(true);
      expect(keys.has(slot), slot).toBe(true);
    }
  });

  it('a chave sai da estrutura, e o texto é o do modelo', () => {
    expect(plan.screenInputs.find((one) => one.key === 'saleItems')?.titleSingular).toBe(`@${NS}/screen.saleItems.singular`);
    expect(textOf(plan, 'screen.saleItems.singular')).toBe('Sale item');
    expect(textOf(plan, 'field.sales.code')).toBe('code');
    expect(textOf(plan, 'list.saleStatuses')).toBe('Sale statuses');
    expect(textOf(plan, 'list.saleStatuses.draft')).toBe('Draft');
  });

  it('o título da tela também sai em plan.screens, e não só no que se aplica ao catálogo', () => {
    expect(plan.screens.find((one) => one.collection === 'sales')?.titleSingular).toBe(`@${NS}/screen.sales.singular`);
  });

  it('a invariante de campo vira o validate do campo, com a referência no lugar da frase', () => {
    const quantity = plan.screens.find((one) => one.collection === 'saleItems')?.fields.find((one) => one.key === 'quantity');
    expect(quantity?.validate).toBe(`if(quantity > 0, null, "@${NS}/rule.saleItems.quantity")`);
    expect(textOf(plan, 'rule.saleItems.quantity')).toBe('A line must sell at least one.');
  });

  it('a invariante de registro entra no pacote dizendo onde a mensagem é usada', () => {
    const record = plan.messages?.entries.find((one) => one.key === 'rule.saleItems.record');
    expect(record?.text).toBe('Items can only change while the sale is a draft.');
    expect(record?.usedBy).toContain('ERROR answer');
  });

  it('rodar de novo sobre o que o plano produziu não propõe nada, e mantém as mesmas chaves', () => {
    const again = buildArtifactPlan(salesBehaviorModel(), applyPlanToCatalog(EMPTY, plan));
    expect(again.screens.every((one) => one.operation === 'unchanged')).toBe(true);
    expect(again.messages?.entries.map((one) => one.key)).toEqual(plan.messages?.entries.map((one) => one.key));
  });
});

describe('o texto da notificação (#90, fase 2)', () => {
  it('vira referência para o passo notify, com o texto no pacote en', () => {
    const plan = buildArtifactPlan(salesBehaviorModel(), EMPTY);
    expect(plan.notifications).toEqual([{
      transition: 'cancel-invoiced',
      effect: 0,
      title: `@${NS}/notify.cancel-invoiced.title`,
      message: `@${NS}/notify.cancel-invoiced.message`,
    }]);
    expect(textOf(plan, 'notify.cancel-invoiced.title')).toBe('Invoiced sale cancelled');
    expect(textOf(plan, 'notify.cancel-invoiced.message')).toBe('An invoiced sale was cancelled.');
  });

  it('a segunda notificação da mesma transição ganha sufixo, e nunca divide a chave da primeira', () => {
    const model = salesBehaviorModel();
    const cancel = model.behavior?.transitions.find((one) => one.name === 'cancel-invoiced');
    if (cancel) cancel.effects = [...cancel.effects, { kind: 'notify', title: 'Refund', message: 'Refund the customer.' }];
    const plan = buildArtifactPlan(model, EMPTY);
    expect(plan.notifications.map((one) => [one.effect, one.title])).toEqual([
      [0, `@${NS}/notify.cancel-invoiced.title`],
      [1, `@${NS}/notify.cancel-invoiced-2.title`],
    ]);
  });

  it('no escritório, a frase vai como está', () => {
    const plan = buildArtifactPlan({ ...salesBehaviorModel(), target: 'screenDefinitions', extensionId: undefined }, EMPTY);
    expect(plan.notifications[0]?.title).toBe('Invoiced sale cancelled');
  });
});

describe('a pergunta do gesto e o botão destrutivo (#91)', () => {
  const asking = (): DomainModel => {
    const model = salesBehaviorModel();
    const cancel = model.behavior?.transitions.find((one) => one.name === 'cancel-invoiced');
    if (cancel) Object.assign(cancel, { irreversible: true, confirm: 'Cancel this invoiced sale? It cannot be undone.' });
    const confirm = model.behavior?.transitions.find((one) => one.name === 'confirm');
    if (confirm) confirm.confirm = 'Confirm this sale?';
    return model;
  };
  const actionOf = (plan: ArtifactPlan, key: string) =>
    plan.screenPlan.screens.flatMap((one) => one.actions).find((one) => one.key === key);

  it('a ação leva a referência da pergunta e, sendo irreversível, o desenho destrutivo', () => {
    const plan = buildArtifactPlan(asking(), EMPTY);
    expect(actionOf(plan, 'cancel-invoiced-sale')).toMatchObject({
      confirmMessage: `@${NS}/action.cancel-invoiced-sale.confirm`,
      danger: true,
    });
    expect(textOf(plan, 'action.cancel-invoiced-sale.confirm')).toBe('Cancel this invoiced sale? It cannot be undone.');
  });

  it('a pergunta sozinha não deixa o botão destrutivo', () => {
    const action = actionOf(buildArtifactPlan(asking(), EMPTY), 'confirm-sale');
    expect(action?.confirmMessage).toBe(`@${NS}/action.confirm-sale.confirm`);
    expect(action?.danger).toBeUndefined();
  });

  it('a ação que não pergunta não ganha nada', () => {
    const action = actionOf(buildArtifactPlan(salesBehaviorModel(), EMPTY), 'invoice-sale');
    expect(action?.confirmMessage).toBeUndefined();
    expect(action?.danger).toBeUndefined();
  });

  it('no escritório, a pergunta vai como está', () => {
    const plan = buildArtifactPlan({ ...asking(), target: 'screenDefinitions', extensionId: undefined }, EMPTY);
    expect(actionOf(plan, 'cancel-invoiced-sale')?.confirmMessage).toBe('Cancel this invoiced sale? It cannot be undone.');
  });
});

describe('o nome da entidade', () => {
  const withLabels = (label?: string, labelPlural?: string): DomainModel => {
    const model = salesModel();
    return {
      ...model,
      entities: model.entities.map((one) => (one.name === 'Sale'
        ? { ...one, ...(label === undefined ? {} : { label }), ...(labelPlural === undefined ? {} : { labelPlural }) }
        : one)),
    };
  };

  it('usa label e labelPlural quando o modelo os declara', () => {
    const plan = buildArtifactPlan(withLabels('Sales order', 'Sales orders'), EMPTY);
    expect(textOf(plan, 'screen.sales.singular')).toBe('Sales order');
    expect(textOf(plan, 'screen.sales.plural')).toBe('Sales orders');
    expect(plan.screenPlan.humanDecisions.some((one) => one.includes('"Sale"') && one.includes('labelPlural'))).toBe(false);
  });

  it('sem plural, repete o singular e devolve a escolha à pessoa', () => {
    const plan = buildArtifactPlan(withLabels('Sales order'), EMPTY);
    expect(textOf(plan, 'screen.sales.plural')).toBe('Sales order');
    expect(plan.screenPlan.humanDecisions.some((one) => one.includes('"Sale"') && one.includes('labelPlural'))).toBe(true);
  });
});

describe('a referência que o pacote já declara vence a derivação', () => {
  it('reaproveita a chave escolhida à mão, com o texto do modelo', () => {
    const catalog = buildDomainCatalog([
      installedScreen('sales', [platformField('code', 'text', { label: `@${NS}/sale.number` })], {
        titleSingular: `@${NS}/sale.title`,
        ownerPluginId: NS,
      }),
    ]);
    const plan = buildArtifactPlan(salesModel(), catalog);
    const sales = plan.screenInputs.find((one) => one.key === 'sales');
    expect(sales?.titleSingular).toBe(`@${NS}/sale.title`);
    expect(sales?.fields.find((one) => one.key === 'code')?.label).toBe(`@${NS}/sale.number`);
    expect(textOf(plan, 'sale.number')).toBe('code');
    expect(textOf(plan, 'field.sales.code')).toBeUndefined();
  });

  it('o texto que o modelo já escreveu como referência passa intacto, sem linha no pacote', () => {
    const model = salesModel();
    const sale = model.entities.find((one) => one.name === 'Sale');
    if (sale) sale.fields = sale.fields.map((one) => (one.key === 'code' ? { ...one, label: '@com.example.shared/code' } : one));
    const plan = buildArtifactPlan(model, EMPTY);
    expect(plan.screenInputs.find((one) => one.key === 'sales')?.fields.find((one) => one.key === 'code')?.label)
      .toBe('@com.example.shared/code');
    expect(plan.messages?.entries.some((one) => one.text === '@com.example.shared/code')).toBe(false);
  });
});

describe('a seção do objeto achatado continua ligada a ele', () => {
  it('a seção vira referência dos dois lados, e o plano de telas ainda sabe de que objeto ela veio', () => {
    const plan = buildArtifactPlan(supportModel(), EMPTY);
    const sections = plan.screenPlan.screens.flatMap((one) => one.sections);
    const fromObject = sections.filter((one) => one.fromValueObject !== undefined);
    expect(fromObject.length).toBeGreaterThan(0);
    for (const section of fromObject) expect(section.name.startsWith('@com.example.support/section.')).toBe(true);
  });
});

describe('o escritório: o que ele digita é dado, e dado não se traduz', () => {
  const office: DomainModel = { ...salesBehaviorModel(), target: 'screenDefinitions', extensionId: undefined };
  const plan = buildArtifactPlan(office, EMPTY);

  it('não há pacote, e o texto fica como o modelo o escreveu', () => {
    expect(plan.messages).toBeNull();
    expect(plan.screenInputs.find((one) => one.key === 'saleItems')?.titleSingular).toBe('Sale item');
    expect(textSlots(plan).some((one) => one.startsWith('@'))).toBe(false);
  });

  it('a invariante de campo também vira validate, com a frase em vez da referência', () => {
    const quantity = plan.screens.find((one) => one.collection === 'saleItems')?.fields.find((one) => one.key === 'quantity');
    expect(quantity?.validate).toBe('if(quantity > 0, null, "A line must sell at least one.")');
  });
});
