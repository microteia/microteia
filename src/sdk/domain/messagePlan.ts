import type { FieldDefinition } from '../../domain/entities/entitySchemas';
import { DEFAULT_LOCALE } from '../../domain/schema/i18n';
import type { BehaviorInvariant, BehaviorState } from './behaviorModel';
import type { CatalogScreenInput, DomainCatalog } from './catalog';
import { collectionOfScreen } from './catalog';
import type { DomainModel } from './domainModel';
import type { ExpandedEmbed } from './toPlatform';
import { collectionOfEntity } from './toPlatform';

/**
 * O TEXTO DO PLANO VIRA CATÁLOGO — a etapa que faltava entre o modelo e o pacote.
 *
 * O guia de autoria exige que todo rótulo de uma extensão seja referência (`@<extensão>/<chave>`) com
 * o texto num pacote `en`. O plano entregava o texto cru, e o trabalho mecânico — inventar a chave,
 * escrever o pacote, trocar cada literal — ficava com quem escreve o `plugin.ts`, sem nada que
 * conferisse se foi feito. Aqui ele é feito uma vez, por regra.
 *
 * Três decisões, e todas protegem a versão SEGUINTE do pacote:
 *
 * - **O texto do modelo é inglês, e é o pacote `en`.** É o idioma-fonte da plataforma, e o que aparece
 *   quando não há tradução instalada: o lado derivado tem de ser o que nunca pode faltar. Os outros
 *   idiomas são tradução das MESMAS chaves, e o plano não traduz.
 * - **A chave sai da estrutura, nunca do texto.** `field.<coleção>.<campo>` não muda quando o rótulo é
 *   reescrito; uma chave derivada do texto mudaria, e o pacote instalado perderia a tradução.
 * - **A referência que o pacote já declara vence a derivação** — a mesma precedência do `sourceId` da
 *   tela. Uma chave que o autor escolheu à mão continua sendo a chave.
 *
 * Com `target: "screenDefinitions"` nada disto roda: o que o escritório digita é dado dele, e dado do
 * escritório não se traduz.
 */

/** A regra do idioma do modelo, escrita uma vez e citada pelo schema e pelo plano. */
export const MODEL_TEXT_IS_ENGLISH =
  'Every text a person reads — an entity label and its plural, a field label, a section, a state option, a key or '
  + 'invariant message — is written in ENGLISH. With target "extension" it becomes the `en` message bundle of the '
  + 'package, and every other language is a translation of the same keys.';

export interface PlannedMessage {
  key: string;
  /** O texto `en`, tal como o modelo o escreveu. */
  text: string;
  /** Onde a referência entra no pacote. */
  usedBy: string;
}

export interface PlannedMessages {
  namespace: string;
  locale: string;
  entries: PlannedMessage[];
  declaredAs: string;
  translations: string;
}

/** Só o que o plano de mensagens lê de uma lista — a forma de `PlannedLookup`, sem depender dela. */
export interface MessagePlanLookup {
  collection: string;
  label: string;
  options?: { key: string; label: string }[];
}

/**
 * O texto de um passo `notify`, pronto para a configuração dele: referência numa extensão, a frase no
 * escritório. `effect` é a posição do efeito na transição, para quando há mais de uma notificação.
 */
export interface PlannedNotification {
  transition: string;
  effect: number;
  title: string;
  message: string;
}

/** O texto da tarefa de uma aprovação, já com a referência no lugar numa extensão. */
export interface PlannedApproval {
  entity: string;
  state: string;
  title: string;
  message?: string;
}

/** Uma regra de campo que o plano propõe: a invariante de escopo `field`, com a mensagem já no lugar. */
export interface PlannedFieldRule {
  collection: string;
  field: string;
  validate: string;
}

export interface MessagePlanInput<L extends MessagePlanLookup> {
  model: DomainModel;
  screenInputs: CatalogScreenInput[];
  embeds: ExpandedEmbed[];
  lookups: L[];
  catalog: DomainCatalog;
}

export interface MessagePlanResult<L extends MessagePlanLookup> {
  screenInputs: CatalogScreenInput[];
  embeds: ExpandedEmbed[];
  lookups: L[];
  /** `null` quando o alvo não é uma extensão. */
  messages: PlannedMessages | null;
  notifications: PlannedNotification[];
  /** A pergunta de cada gesto que confirma, pelo nome da transição — referência numa extensão. */
  confirmations: Record<string, string>;
  /** O rótulo de cada pergunta do gesto, por transição e chave — referência numa extensão. */
  askLabels: Record<string, Record<string, string>>;
  approvals: PlannedApproval[];
}

export const messageReference = (namespace: string, key: string): string => `@${namespace}/${key}`;

const isReference = (text: string): boolean => /^@[^/\s]+\/\S+$/.test(text);

/** A chave de uma referência do mesmo espaço de nomes, ou `undefined`. */
const ownKey = (text: string | undefined, namespace: string): string | undefined => {
  const prefix = `@${namespace}/`;
  return text !== undefined && text.startsWith(prefix) ? text.slice(prefix.length) : undefined;
};

const slug = (text: string): string =>
  text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';

/** A mensagem dentro do `validate`: a expressão DEVOLVE o texto do erro, e `null` aceita. */
export const validateExpression = (expression: string, message: string): string =>
  `if(${expression}, null, ${JSON.stringify(message)})`;

/**
 * O registro das chaves. Uma chave pedida duas vezes com o MESMO texto é a mesma mensagem (a seção
 * citada por cada campo dela); com texto diferente, ganha sufixo — duas mensagens nunca dividem uma
 * chave.
 */
interface MessageLedger {
  refer: (text: string, key: string, usedBy: string) => string;
  entries: () => PlannedMessage[];
}

const messageLedger = (namespace: string): MessageLedger => {
  const byKey = new Map<string, PlannedMessage>();
  return {
    refer: (text, key, usedBy) => {
      if (isReference(text)) return text;
      let candidate = key;
      for (let suffix = 2; ; suffix += 1) {
        const taken = byKey.get(candidate);
        if (taken === undefined) {
          byKey.set(candidate, { key: candidate, text, usedBy });
          break;
        }
        if (taken.text === text) break;
        candidate = `${key}-${suffix}`;
      }
      return messageReference(namespace, candidate);
    },
    entries: () => [...byKey.values()],
  };
};

const screenOf = (catalog: DomainCatalog, collection: string): CatalogScreenInput | undefined =>
  catalog.screens.find((one) => collectionOfScreen(one) === collection);

const ruleAnchor = (invariant: BehaviorInvariant): string | undefined => {
  if (invariant.scope === 'field') return invariant.field;
  if (invariant.scope === 'transition') return invariant.transition;
  if (invariant.scope === 'record') return 'record';
  return undefined;
};

/**
 * Onde a mensagem de cada invariante entra. Só a de escopo `field` tem lugar declarativo próprio — o
 * `validate` do campo, que o plano escreve. As outras são resposta de fluxo ou recusa de gesto, e o
 * plano diz onde, sem escrever o passo.
 */
const invariantUsage = (invariant: BehaviorInvariant, collection: string): string => {
  if (invariant.scope === 'field') return `field "${collection}.${invariant.field ?? ''}": logic.validate`;
  if (invariant.scope === 'transition') {
    return invariant.enforcement === 'blocks'
      ? `transition "${invariant.transition ?? ''}": the message of the field rule that refuses the passage`
      : `transition "${invariant.transition ?? ''}": the ERROR answer of the flow, before its exit`;
  }
  return `screen "${collection}": the ERROR answer of the flow that validates the record, before its exit`;
};

const withFieldRule = (definition: FieldDefinition, validate: string): FieldDefinition => ({
  ...definition,
  logic: { ...(definition.logic ?? {}), validate },
});

/**
 * As invariantes de campo, já como `validate` — com a mensagem como texto ou como referência. Roda nos
 * dois alvos: a regra mora no campo nos dois, o que muda é só se a mensagem é traduzível.
 */
export const plannedFieldRules = (
  model: DomainModel,
  message: (invariant: BehaviorInvariant, collection: string) => string,
): PlannedFieldRule[] => {
  const collections = new Map(model.entities.map((entity) => [entity.name, collectionOfEntity(entity)]));
  return (model.behavior?.invariants ?? [])
    .filter((one) => one.scope === 'field' && one.field !== undefined && one.expression.trim() !== '')
    .flatMap((invariant) => {
      const collection = collections.get(invariant.entity) ?? invariant.entity;
      return [{
        collection,
        field: invariant.field as string,
        validate: validateExpression(invariant.expression, message(invariant, collection)),
      }];
    });
};

const applyFieldRules = (screenInputs: CatalogScreenInput[], rules: readonly PlannedFieldRule[]): CatalogScreenInput[] =>
  screenInputs.map((screen) => {
    const mine = rules.filter((rule) => rule.collection === collectionOfScreen(screen));
    if (mine.length === 0) return screen;
    return {
      ...screen,
      fields: screen.fields.map((field) => {
        const rule = mine.find((one) => one.field === field.key);
        return rule === undefined ? field : withFieldRule(field, rule.validate);
      }),
    };
  });

/**
 * As notificações do modelo, com o texto que `text` dá a cada uma. A chave é da TRANSIÇÃO, e a segunda
 * notificação da mesma transição ganha sufixo — `notify.<transição>-2`.
 */
const plannedNotifications = (
  model: DomainModel,
  text: (value: string, key: string, usedBy: string) => string,
): PlannedNotification[] => (model.behavior?.transitions ?? []).flatMap((transition) => {
  let seen = 0;
  return transition.effects.flatMap((effect, index): PlannedNotification[] => {
    if (effect.kind !== 'notify' || effect.title === undefined || effect.message === undefined) return [];
    seen += 1;
    const base = seen === 1 ? `notify.${transition.name}` : `notify.${transition.name}-${seen}`;
    const where = `transition "${transition.name}": the notify step`;
    return [{
      transition: transition.name,
      effect: index,
      title: text(effect.title, `${base}.title`, `${where}, input title`),
      message: text(effect.message, `${base}.message`, `${where}, input message`),
    }];
  });
});

/** A pergunta de cada gesto que confirma. A chave é da AÇÃO, que é o que a pessoa aperta. */
const plannedConfirmations = (
  model: DomainModel,
  text: (value: string, key: string, usedBy: string) => string,
): Record<string, string> => Object.fromEntries((model.behavior?.transitions ?? []).flatMap((transition) => {
  if (transition.confirm === undefined || transition.trigger.kind !== 'user-action') return [];
  const action = transition.trigger.action;
  return [[transition.name, text(transition.confirm, `action.${action}.confirm`, `record action "${action}": confirmMessage`)]];
}));

const plannedApprovals = (
  model: DomainModel,
  text: (value: string, key: string, usedBy: string) => string,
): PlannedApproval[] => {
  const collections = new Map(model.entities.map((entity) => [entity.name, collectionOfEntity(entity)]));
  return (model.behavior?.approvals ?? []).filter((one) => one.title.trim() !== '').map((approval) => {
    const base = `approval.${collections.get(approval.entity) ?? approval.entity}.${approval.state}`;
    const where = `the approval of "${approval.state}": the approval step`;
    return {
      entity: approval.entity,
      state: approval.state,
      title: text(approval.title, `${base}.title`, `${where}, input title`),
      ...(approval.message === undefined ? {} : { message: text(approval.message, `${base}.message`, `${where}, input message`) }),
    };
  });
};

const plannedAskLabels = (
  model: DomainModel,
  text: (value: string, key: string, usedBy: string) => string,
): Record<string, Record<string, string>> => Object.fromEntries((model.behavior?.transitions ?? []).flatMap((transition) => {
  if (transition.asks === undefined || transition.trigger.kind !== 'user-action') return [];
  const action = transition.trigger.action;
  return [[transition.name, Object.fromEntries(transition.asks
    .filter((ask) => ask.label.trim() !== '')
    .map((ask) => [ask.key, text(ask.label, `param.${action}.${ask.key}`, `record action "${action}": parameter "${ask.key}"`)]))]];
}));

const stateOf = (model: DomainModel, lookup: string): BehaviorState | undefined =>
  model.behavior?.states.find((one) => one.lookup === lookup);

/**
 * O plano de mensagens. Devolve as telas, os objetos achatados e as listas com o texto trocado pela
 * referência — os três juntos, porque o plano de telas casa a seção de um objeto achatado pelo TEXTO
 * dela, e trocar de um lado só desfaria a ligação.
 */
export const planMessages = <L extends MessagePlanLookup>(input: MessagePlanInput<L>): MessagePlanResult<L> => {
  const { model, catalog } = input;
  const namespace = model.target === 'extension' ? model.extensionId?.trim() : undefined;

  if (namespace === undefined || namespace === '') {
    const literal = plannedFieldRules(model, (invariant) => invariant.message);
    return {
      ...input,
      screenInputs: applyFieldRules(input.screenInputs, literal),
      messages: null,
      notifications: plannedNotifications(model, (value) => value),
      confirmations: plannedConfirmations(model, (value) => value),
      askLabels: plannedAskLabels(model, (value) => value),
      approvals: plannedApprovals(model, (value) => value),
    };
  }

  const ledger = messageLedger(namespace);
  const sectionKeys = new Map<string, string>();

  const screenInputs = input.screenInputs.map((screen): CatalogScreenInput => {
    const collection = collectionOfScreen(screen);
    const existing = screenOf(catalog, collection);
    const keyOr = (existingText: string | undefined, derived: string): string => ownKey(existingText, namespace) ?? derived;
    const where = `screen "${collection}"`;

    const fields = screen.fields.map((field): FieldDefinition => {
      const before = existing?.fields.find((one) => one.key === field.key);
      const label = ledger.refer(field.label, keyOr(before?.label, `field.${collection}.${field.key}`), `field "${collection}.${field.key}": label`);
      const text = field.section?.trim();
      if (text === undefined || text === '') return { ...field, label };
      const sectionKey = keyOr(before?.section ?? undefined, `section.${collection}.${slug(text)}`);
      const section = ledger.refer(text, sectionKey, `${where}: section of the form`);
      sectionKeys.set(`${collection}\u0000${text}`, section);
      return { ...field, label, section };
    });

    const keys = screen.keys?.map((key) => {
      if (key.message === undefined || key.message.trim() === '') return key;
      const before = existing?.keys?.find((one) => one.name === key.name);
      return {
        ...key,
        message: ledger.refer(key.message, keyOr(before?.message, `key.${collection}.${key.name}`), `${where}: key "${key.name}", message`),
      };
    });

    return {
      ...screen,
      titleSingular: ledger.refer(screen.titleSingular, keyOr(existing?.titleSingular, `screen.${collection}.singular`), `${where}: titleSingular`),
      ...(screen.titlePlural === undefined
        ? {}
        : { titlePlural: ledger.refer(screen.titlePlural, keyOr(existing?.titlePlural, `screen.${collection}.plural`), `${where}: titlePlural`) }),
      fields,
      ...(keys === undefined ? {} : { keys }),
    };
  });

  const collectionOfName = new Map(model.entities.map((entity) => [entity.name, collectionOfEntity(entity)]));
  const embeds = input.embeds.map((embed) => {
    const collection = collectionOfName.get(embed.entity) ?? embed.entity;
    const section = sectionKeys.get(`${collection}\u0000${embed.section.trim()}`);
    return section === undefined ? embed : { ...embed, section };
  });

  const lookups = input.lookups.map((lookup): L => {
    const before = catalog.lookups.find((one) => one.collection === lookup.collection);
    const state = stateOf(model, lookup.collection);
    return {
      ...lookup,
      label: ledger.refer(lookup.label, ownKey(before?.label, namespace) ?? `list.${lookup.collection}`, `list "${lookup.collection}": label`),
      ...(lookup.options === undefined
        ? {}
        : {
          options: lookup.options.map((option) => ({
            ...option,
            label: ledger.refer(
              option.label,
              `list.${lookup.collection}.${option.key}`,
              `list "${lookup.collection}": seeded option "${option.key}"${state === undefined ? '' : ` (state of ${state.entity})`}`,
            ),
          })),
        }),
    };
  });

  const anchors = new Map<string, number>();
  const invariantKey = new Map<BehaviorInvariant, string>();
  for (const invariant of model.behavior?.invariants ?? []) {
    const anchor = ruleAnchor(invariant);
    if (anchor === undefined || invariant.message.trim() === '') continue;
    const collection = collectionOfName.get(invariant.entity) ?? invariant.entity;
    const base = `rule.${collection}.${anchor}`;
    const seen = (anchors.get(base) ?? 0) + 1;
    anchors.set(base, seen);
    invariantKey.set(invariant, ledger.refer(
      invariant.message,
      seen === 1 ? base : `${base}-${seen}`,
      invariantUsage(invariant, collection),
    ));
  }
  const rules = plannedFieldRules(model, (invariant) => invariantKey.get(invariant) ?? invariant.message);
  const notifications = plannedNotifications(model, ledger.refer);
  const confirmations = plannedConfirmations(model, ledger.refer);
  const askLabels = plannedAskLabels(model, ledger.refer);
  const approvals = plannedApprovals(model, ledger.refer);

  return {
    screenInputs: applyFieldRules(screenInputs, rules),
    embeds,
    lookups,
    notifications,
    confirmations,
    askLabels,
    approvals,
    messages: {
      namespace,
      locale: DEFAULT_LOCALE,
      entries: ledger.entries(),
      declaredAs: `contributes: [messageBundleContribution({ locale: '${DEFAULT_LOCALE}', namespace: '${namespace}', `
        + 'messages: { <key>: <text>, ... } })] — one entry per line of `entries`, the key as it is, and every text slot of '
        + 'this plan already holds the reference (`@<namespace>/<key>`). Write the references as given; a literal in their '
        + 'place is text no catalog translates',
      translations: 'Every other language is ONE more bundle with the same namespace and the same keys — '
        + `messageBundleContribution({ locale: 'pt-BR', namespace: '${namespace}', messages }). The plan does not translate. `
        + 'A key missing from a bundle shows the en text; a key missing from en shows the key itself',
    },
  };
};
