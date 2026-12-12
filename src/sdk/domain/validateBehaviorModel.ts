import type { EditWindowSpec } from '../../domain/schema/editWindow';
import { KERNEL_PERMISSIONS } from '../../domain/schema/access/kernelPermissions';
import { CRUD_ACTIONS, isValidAccessPermissionId } from '../../domain/schema/access/permission';
import type {
  BehaviorEffect,
  BehaviorInvariant,
  BehaviorModel,
  BehaviorState,
  BehaviorTransition,
} from './behaviorModel';
import { A_STATE_IS_A_KEY, effectEntity, enforcementOfScope, isFanOut, isSelfLoop, originsOf, originsText, writesThroughReference } from './behaviorModel';
import type { ApprovalWorkflow, MappedTransition } from './behaviorMapping';
import {
  DESCRIPTION_REQUIRED_BECAUSE,
  DOCUMENT_EFFECT_OUTPUTS,
  approvalWorkflowOf,
  followUpOf,
  mapTransition,
  maxThroughHops,
  referenceWritesOf,
  timeoutDays,
} from './behaviorMapping';
import { APPROVAL_EXPIRED_OUTCOME, DEFAULT_APPROVAL_OUTCOMES, MAX_APPROVAL_DAYS } from '../../domain/schema/workflowTask';
import { MAX_WAIT_DAYS } from '../../domain/schema/workflowWait';

/** Os desfechos que uma decisão segue — os do kernel, já traduzidos, mais o vencimento do prazo. */
const APPROVAL_OUTCOMES = [...DEFAULT_APPROVAL_OUTCOMES.map((one) => one.key), APPROVAL_EXPIRED_OUTCOME] as const;
import { PORTAL_ROLE_MAX_LENGTH, isValidPortalRole } from '../../domain/schema/portalRole';
import { ACTION_SYSTEM_PARAMETER_KEYS } from '../../domain/entities/Action';
import { FIELD_EXPRESSION_FUNCTION_NAMES, extractFieldExpressionDependencies } from '../../domain/schema/fieldExpression';
import {
  MAX_DELAY_DAYS,
  MIN_SCHEDULE_INTERVAL_MINUTES,
  dateReachedIssues,
  parseDelayDuration,
  scheduleIssues,
} from '../../domain/schema/workflowClock';
import type { DomainCatalog } from './catalog';
import type { DomainEntity, DomainIssue, DomainModel, DomainRelationship } from './domainModel';
import { canonicalRelationship } from './storageMapping';
import type { DomainIssueCode } from './detectors';
import { collectionOfEntity } from './toPlatform';

/**
 * O MOTOR DETERMINÍSTICO DO COMPORTAMENTO. Nada aqui pergunta a um modelo de linguagem se uma
 * transição "parece" faltar permissão: cada detector é uma comparação sobre o modelo, sobre o
 * catálogo real e sobre a tabela de mecanismos.
 *
 * As três decisões do irmão valem inteiras, e uma quarta é própria daqui:
 *
 * - **A identidade do estado é a CHAVE.** Comparar rótulo é o defeito mais barato de escrever e o
 *   mais caro de achar: funciona no dia em que foi escrito e para na primeira tradução, sem sintoma.
 * - **O que faz o ciclo convergir é a condição, não a boa intenção.** Um efeito que grava no campo
 *   que dispara o próprio gatilho é seguro exatamente quando a condição para de casar depois da
 *   gravação — que é o motivo por que o recompute de agregados é seguro, e por que
 *   `publishWorkflowEventOnEntityChange` não publica quando nada mudou.
 * - **Sem ator, `hasPermission` responde NÃO.** Está escrito em `accessFns.ts`, e é decisivo: uma
 *   permissão numa transição de gatilho de evento não é configuração frouxa, é fluxo que nunca roda.
 * - **Onde não há mecanismo, a resposta é a recusa com o caminho ao lado.** Relógio e unicidade não
 *   existem nesta plataforma, e simulá-los custaria mais que a ausência deles.
 */

export interface BehaviorValidation {
  issues: DomainIssue[];
  /** As transições traduzidas. Definição ÚNICA: nada as reinterpreta depois. */
  transitions: MappedTransition[];
  /** Um fluxo por aprovação; as transições de decisão são os ramos dele. */
  approvals: ApprovalWorkflow[];
}

/** O que dispara a transição, numa frase — para as mensagens que dizem por que um gesto não cabe ali. */
const triggeredBy = (trigger: BehaviorTransition['trigger']): string => {
  switch (trigger.kind) {
    case 'user-action': return 'a person';
    case 'entity-event': return trigger.event === 'deleted' ? 'a delete' : 'a save';
    case 'schedule': return 'a clock';
    case 'date-reached': return 'a date';
    case 'decision': return 'the decision of an approval';
    case 'timeout': return 'a timeout';
  }
};

const make = (
  code: DomainIssueCode,
  severity: DomainIssue['severity'],
  draft: Omit<DomainIssue, 'code' | 'severity'>,
): DomainIssue => ({ code, severity, ...draft });

// ─── O vocabulário que uma expressão pode citar ───────────────────────────────

/**
 * O que uma expressão vê, e que portanto não é referência a outro registro. `record`, `isNew`,
 * `role` e `surface` são o escopo da declaração de uma ação; `event` e `old` são o do passo.
 */
const SCOPE_TOKENS = new Set([
  'true', 'false', 'null', 'value', 'self', 'old', 'event', 'record', 'isNew', 'role', 'surface',
  'id', 'changeType', 'now', 'today', 'user',
]);

/**
 * Os identificadores de RAIZ de uma expressão. Literais de texto saem primeiro (um nome de coleção
 * dentro de uma string não é uma leitura), depois os segmentos de acesso a membro — em `sale.status`
 * o que interessa é `sale` — e por fim as chamadas de função, que nunca são referência a registro.
 */
const rootTokens = (expression: string): string[] => {
  const withoutText = expression.replace(/"[^"]*"|'[^']*'/g, ' ');
  const withoutMembers = withoutText.replace(/\.\s*[A-Za-z_][A-Za-z0-9_]*/g, ' ');
  const tokens: string[] = [];
  const pattern = /[A-Za-z_][A-Za-z0-9_]*/g;
  let match = pattern.exec(withoutMembers);
  while (match !== null) {
    const after = withoutMembers.slice(match.index + match[0].length).trimStart();
    if (!after.startsWith('(')) tokens.push(match[0]);
    match = pattern.exec(withoutMembers);
  }
  return tokens;
};

const FUNCTION_NAMES = new Set(FIELD_EXPRESSION_FUNCTION_NAMES);

// ─── As entidades, do modelo e do que já existe ───────────────────────────────

interface BehaviorEntityHandle {
  name: string;
  collection: string;
  /** `plainText`: um texto que a pessoa digita — o único lugar de onde um endereço pode vir. */
  fields: Map<string, { type?: string; lookup?: string; isAggregate: boolean; isDerived: boolean; plainText: boolean }>;
  denormKeys: Set<string>;
  /** Os nomes das chaves declaradas — é a elas que uma invariante de coleção aponta. */
  keyNames: Set<string>;
  /** A janela de edição que o MODELO declara. A do escritório não chega ao catálogo. */
  editWindow?: EditWindowSpec;
}

const handleOfModelEntity = (entity: DomainEntity, model: DomainModel): BehaviorEntityHandle => ({
  name: entity.name,
  collection: collectionOfEntity(entity),
  ...(entity.editWindow === undefined ? {} : { editWindow: entity.editWindow }),
  keyNames: new Set([
    ...(entity.keys ?? []).map((key) => key.name),
    ...entity.fields.filter((field) => field.unique === true).map((field) => `field:${field.key}`),
  ]),
  fields: new Map(entity.fields.map((field) => [field.key, {
    ...(field.type === undefined ? {} : { type: field.type }),
    ...(field.lookup === undefined ? {} : { lookup: field.lookup }),
    isAggregate: field.aggregation !== undefined,
    isDerived: field.semanticType === 'derived',
    plainText: field.semanticType === 'scalar' && field.lookup === undefined && (field.type ?? 'text') === 'text',
  }])),
  denormKeys: new Set(
    model.relationships
      .filter((one) => one.sourceEntity === entity.name && one.denormalize !== undefined)
      .map((one) => one.denormalize?.denormKey as string),
  ),
});

const buildHandles = (model: DomainModel, catalog: DomainCatalog): Map<string, BehaviorEntityHandle> => {
  const handles = new Map<string, BehaviorEntityHandle>();
  for (const entity of model.entities) {
    const handle = handleOfModelEntity(entity, model);
    handles.set(entity.name, handle);
    handles.set(handle.collection, handle);
  }
  for (const entity of catalog.entities) {
    if (handles.has(entity.collection)) continue;
    handles.set(entity.collection, {
      name: entity.collection,
      collection: entity.collection,
      fields: new Map(entity.fields.map((field) => [field.key, {
        type: field.type,
        ...(field.lookupCollection === undefined ? {} : { lookup: field.lookupCollection }),
        isAggregate: field.aggregation !== undefined,
        isDerived: field.aggregation !== undefined || field.computeExpression !== undefined,
        plainText: field.type === 'text' && field.aggregation === undefined && field.computeExpression === undefined,
      }])),
      denormKeys: new Set(),
      keyNames: new Set((entity.keys ?? []).map((key) => key.name)),
    });
  }
  return handles;
};

/** Todo nome pelo qual um CONJUNTO de registros pode ser citado — o que uma condição não enxerga. */
const recordVocabulary = (model: DomainModel, catalog: DomainCatalog): Set<string> => {
  const names = new Set<string>();
  for (const entity of model.entities) {
    names.add(entity.name);
    names.add(collectionOfEntity(entity));
  }
  for (const entity of catalog.entities) names.add(entity.collection);
  for (const list of [...catalog.lookups, ...catalog.tagLists]) names.add(list.collection);
  return names;
};

// ─── Estados ──────────────────────────────────────────────────────────────────

const STATE_FIELD_TYPE = 'select';

const stateIssues = (
  behavior: BehaviorModel,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): DomainIssue[] => {
  const issues: DomainIssue[] = [];
  const seen = new Set<string>();

  for (const state of behavior.states) {
    if (seen.has(state.entity)) {
      issues.push(make('behavior.state.duplicate', 'error', {
        entity: state.entity,
        field: state.field,
        message: `"${state.entity}" declares more than one state machine.`,
        suggestion: 'One entity, one state field. A second axis that really varies on its own is a second field, '
          + 'and then it is a second machine over a different entity or a plain scalar.',
        howToDeclareException: 'None.',
      }));
      continue;
    }
    seen.add(state.entity);

    const keys = new Set<string>();
    for (const option of state.options) {
      if (keys.has(option.key)) {
        issues.push(make('behavior.state.duplicate', 'error', {
          entity: state.entity,
          field: state.field,
          message: `Two options of "${state.field}" share the key "${option.key}".`,
          suggestion: `${A_STATE_IS_A_KEY} Two options with one key are one option with two labels.`,
          howToDeclareException: 'None.',
        }));
      }
      keys.add(option.key);
    }

    const handle = handles.get(state.entity);
    if (handle === undefined) continue;

    const field = handle.fields.get(state.field);
    if (field === undefined) {
      issues.push(make('behavior.state.field-not-declared', 'error', {
        entity: state.entity,
        field: state.field,
        message: `"${state.entity}" has no field "${state.field}", so there is nowhere for the state to be stored.`,
        suggestion: `Declare it in the domain model: { key: "${state.field}", semanticType: "scalar", `
          + `type: "${STATE_FIELD_TYPE}", lookup: "<the list of options>" }.`,
        howToDeclareException: 'None. A state machine over a field that does not exist is a diagram, not a declaration.',
      }));
      continue;
    }

    if (field.type !== STATE_FIELD_TYPE || field.lookup === undefined) {
      issues.push(make('behavior.state.field-not-a-list', 'error', {
        entity: state.entity,
        field: state.field,
        message: `"${state.entity}.${state.field}" is ${field.type === undefined ? 'untyped' : `a "${field.type}"`}`
          + `${field.lookup === undefined ? ' with no list behind it' : ''}, so the ${state.options.length} option keys `
          + 'declared here have nowhere to be written.',
        suggestion: `Make it { type: "${STATE_FIELD_TYPE}", lookup: "<collection>" }. The list travels in the package as `
          + 'a declaration and the options are SEEDED once, on install; from then on they are the office\'s data, '
          + 'which is why renaming a label never breaks a transition and why the key is the identity.',
        howToDeclareException: 'None.',
      }));
      continue;
    }

    if (state.lookup !== undefined && state.lookup !== field.lookup) {
      issues.push(make('behavior.state.field-not-a-list', 'error', {
        entity: state.entity,
        field: state.field,
        message: `The state says its options live in "${state.lookup}" and the field reads them from "${field.lookup}".`,
        suggestion: 'Two lists for one field means the office can pick an option no transition knows. Point both at the same one.',
        howToDeclareException: 'None.',
      }));
    }
  }

  return issues;
};

// ─── Alcance ──────────────────────────────────────────────────────────────────

/**
 * O que ENTRA num estado sem ser uma transição dele: o efeito de um fluxo de OUTRA entidade que
 * grava o campo do estado.
 *
 * O detector só olhava `behavior.transitions` da própria entidade, e por isso acusava de
 * inalcançável o estado que o vizinho atinge. `create-record` é mecanismo real: o registro novo nasce
 * com o estado gravado pelo passo `upsert`. `set-field` e `update-record` sobre outra entidade são
 * recusados por `recordSelectorIssues` (não há como dizer QUAL registro), mas continuam contando aqui:
 * o relatório aponta a causa uma vez, e não a repete como um estado inalcançável.
 *
 * Quando o valor gravado é uma EXPRESSÃO, não se sabe qual chave sai dela, e a resposta é a mais
 * frouxa das duas: todas contam como atingidas. Um `unreachable` errado ensina a ignorar o relatório,
 * e a partir daí ele não protege mais nada.
 */
interface EffectWrites {
  /** As chaves que um efeito de fora comprovadamente grava. */
  written: Set<string>;
  /**
   * Os efeitos que gravam o campo do estado com uma EXPRESSÃO, e por isso calaram a verificação para
   * esta entidade inteira. Cada um é `"<transição>" via <kind>`.
   */
  byExpression: string[];
}

const keysWrittenByEffects = (behavior: BehaviorModel, state: BehaviorState): EffectWrites => {
  const keys = new Set(state.options.map((one) => one.key));
  const written = new Set<string>();
  const byExpression: string[] = [];

  for (const transition of behavior.transitions) {
    for (const effect of transition.effects) {
      if (effect.kind !== 'set-field' && effect.kind !== 'update-record' && effect.kind !== 'create-record') continue;
      if (effectEntity(effect, transition) !== state.entity) continue;
      if (effect.field !== state.field) continue;
      const value = effect.value;
      if (value === undefined) continue;
      const literal = /^(["'])(.*)\1$/.exec(value)?.[2] ?? value;
      if (keys.has(literal)) {
        written.add(literal);
        continue;
      }
      byExpression.push(`"${transition.name}" via ${effect.kind}`);
      for (const key of keys) written.add(key);
    }
  }
  return { written, byExpression };
};

/**
 * Um estado sem entrada é inalcançável; um sem saída é o fim, e a diferença entre "é o fim" e
 * "esqueci a saída" não se lê no modelo — por isso o fim é DECLARADO. Laço declarado (`from` igual a
 * `to`) não conta como entrada nem como saída: ele não leva a lugar nenhum, é o que ele significa.
 */
const reachabilityIssues = (behavior: BehaviorModel): DomainIssue[] => {
  const issues: DomainIssue[] = [];

  for (const state of behavior.states) {
    const keys = state.options.map((one) => one.key);
    const moving = behavior.transitions.filter((one) => one.entity === state.entity && !isSelfLoop(one));
    const { written: byEffect, byExpression } = keysWrittenByEffects(behavior, state);
    const inbound = new Set([...moving.map((one) => one.to), ...byEffect]);
    // Uma gravação de fora tira o registro de onde ele estava: ela é saída de todo estado, menos do
    // único que ela mesma escreve — desse ela não sai, escreve o valor que já estava lá.
    const leftByEffect = keys.filter((key) => [...byEffect].some((written) => written !== key));

    // O CUSTO DO AFROUXAMENTO, dito em vez de suposto. Efeito com valor literal conta como entrada
    // daquela chave; efeito com EXPRESSÃO conta como entrada de TODAS, porque não se sabe qual chave
    // sai dela — e a partir daí nenhum estado desta entidade pode ser acusado de inalcançável nem de
    // sem-saída. É a direção segura, e é silenciosa: quem lê o relatório limpo leria "está tudo
    // verificado", quando o certo é "não há como verificar aqui".
    if (byExpression.length > 0) {
      issues.push(make('behavior.state.reachability-not-verifiable', 'info', {
        entity: state.entity,
        field: state.field,
        message: `Reachability is not verifiable for "${state.entity}": ${byExpression.join(', ')} writes `
          + `"${state.field}" with a computed value, so every one of the ${keys.length} option keys counts as both `
          + 'reachable and escapable and neither check can fire on this entity.',
        suggestion: 'If the expression really resolves to one of a few keys, write one effect per key with the literal '
          + 'value and let the guard choose between the transitions — then the check works again. If it genuinely '
          + 'computes the key, nothing here is wrong, and this is the note saying the two checks are off for this '
          + 'entity rather than passing it.',
        howToDeclareException: 'None needed — this is information. The alternative was accusing a state that a '
          + 'computed write does reach, and one wrong accusation is how a report stops being read.',
      }));
    }
    const outbound = new Set([...moving.flatMap(originsOf), ...leftByEffect]);
    const terminal = new Set(state.terminal ?? []);

    for (const key of keys) {
      if (!inbound.has(key) && key !== state.initial) {
        issues.push(make('behavior.state.unreachable', 'error', {
          entity: state.entity,
          field: state.field,
          message: `No transition ever puts "${state.entity}.${state.field}" into "${key}", and it is not the initial state.`,
          suggestion: state.initial === undefined
            ? `Declare initial: "${key}" if that is where a record is born, or write the transition that reaches it.`
            : `Write the transition that reaches "${key}", or drop the option — an option nothing selects is a promise `
              + 'the office will read on the screen and never see happen.',
          howToDeclareException: `Declare it as the initial state, or as one the office sets by hand — and then it is a `
            + 'plain select, not a state machine.',
        }));
      }
      if (!outbound.has(key) && !terminal.has(key)) {
        issues.push(make('behavior.state.dead-end', 'error', {
          entity: state.entity,
          field: state.field,
          message: `Nothing leaves "${key}", and it is not declared terminal.`,
          suggestion: `If it is the end, say so: terminal: ["${key}"]. If it is not, the transition out of it is missing.`,
          howToDeclareException: `terminal: ["${key}"] is the declaration. There is no third reading.`,
        }));
      }
    }
  }

  return issues;
};

// ─── Transições ───────────────────────────────────────────────────────────────

const permissionIssues = (
  transition: BehaviorTransition,
  knownPermissions: ReadonlySet<string>,
): DomainIssue[] => {
  const issues: DomainIssue[] = [];
  const { permission, actor, trigger } = transition;

  if (actor !== undefined && permission === undefined) {
    issues.push(make('behavior.transition.actor-without-permission', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `The rule behind "${transition.name}" names an actor ("${actor}") and the transition asks nothing of them, `
        + 'so everyone who can open the record can make it happen.',
      suggestion: 'Give it permission: "<resource>.<action>". There are no roles per office in this platform — the office '
        + 'builds its own profiles and every check asks for a PERMISSION, so "only the manager" is only ever expressible '
        + 'as one.',
      howToDeclareException: 'If the actor is prose and not a restriction ("the seller confirms" meaning whoever is '
        + 'looking at it), drop the actor. Leaving both is what nobody can tell apart later.',
    }));
  }

  if (permission === undefined) return issues;

  if (!isValidAccessPermissionId(permission)) {
    issues.push(make('behavior.transition.permission-invalid', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${permission}" is not a permission identifier.`,
      suggestion: 'It is exactly "resource.action" — lower-case action. A role name ("manager", "admin") is not a '
        + 'permission: the office invents its own profiles and groups permissions into them.',
      howToDeclareException: 'None.',
    }));
    return issues;
  }

  if (trigger.kind !== 'user-action') {
    issues.push(make('behavior.transition.permission-on-event-trigger', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" is triggered by ${triggeredBy(trigger)} and requires `
        + `"${permission}". Nobody called it, so there is no actor, and hasPermission answers false — always. The flow `
        + 'either never runs or the permission is decoration; both are silent.',
      suggestion: 'A permission is only answerable when a person acts: make the trigger { kind: "user-action", action } '
        + 'and the check lives in the action (hiddenWhen / disabledWhen) and in the step condition. If the passage really '
        + 'must follow a save, then it is not restricted — restrict the GESTURE that causes the save instead.',
      howToDeclareException: 'None. Granting on absence of a person would turn "nobody triggered this" into "can do '
        + 'anything", which is why the engine answers false.',
    }));
  }

  if (!knownPermissions.has(permission)) {
    issues.push(make('behavior.transition.permission-undeclared', 'info', {
      entity: transition.entity,
      field: transition.name,
      message: `"${permission}" is neither derived from a collection nor one the kernel declares, so nothing offers it `
        + 'to the office when it builds a profile.',
      suggestion: 'Declare it in the package: contributes: [accessPermissionContribution({ id, name, description })]. '
        + 'It is metadata with no code to review, so any package may declare one.',
      howToDeclareException: 'Nothing to declare — this is information. It is a defect only if the package ships '
        + 'without it.',
    }));
  }

  return issues;
};

const guardIssues = (
  transition: BehaviorTransition,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
  vocabulary: ReadonlySet<string>,
): DomainIssue[] => {
  const guard = transition.guard;
  if (guard === undefined) return [];
  const handle = handles.get(transition.entity);
  const foreign = rootTokens(guard.expression).filter((token) =>
    !SCOPE_TOKENS.has(token)
    && !FUNCTION_NAMES.has(token)
    && !(handle?.fields.has(token) ?? false)
    && !(handle?.denormKeys.has(token) ?? false)
    && vocabulary.has(token));

  if (foreign.length === 0) return [];

  return [make('behavior.guard.needs-other-records', 'error', {
    entity: transition.entity,
    field: transition.name,
    message: `The guard of "${transition.name}" reads ${foreign.map((one) => `"${one}"`).join(', ')}, which is a set of `
      + 'records. A condition is evaluated over the ONE record in hand and never queries: the reference resolves to '
      + 'nothing and the guard quietly answers false.',
    suggestion: 'Query first, then decide: a step { stepDefinitionId: "query" } publishes count, results and first, and '
      + 'the condition node after it compares THOSE outputs. That is the shape, and it costs one more step.',
    howToDeclareException: 'If the value is read often and belongs to the record anyway, denormalize it on the '
      + 'relationship (denormalize: { denormKey, fields, reason }) and the guard reads it as `<denormKey>.<field>` — the '
      + 'current value of the target, with nothing copied.',
  })];
};

const stateKeyIssues = (
  transition: BehaviorTransition,
  state: BehaviorState | undefined,
): DomainIssue[] => {
  if (state === undefined) {
    return [make('behavior.transition.unknown-state', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" moves "${transition.entity}" from ${originsText(transition)} to "${transition.to}", and no `
        + 'state machine is declared for that entity.',
      suggestion: 'Declare it in behavior.states: { entity, field, options } — the field that holds the state and the '
        + 'options it admits, by key.',
      howToDeclareException: 'None.',
    })];
  }

  const issues: DomainIssue[] = [];
  const keys = new Set(state.options.map((one) => one.key));
  const byLabel = new Map(state.options.map((one) => [one.label.toLowerCase(), one.key]));

  const sides = [...originsOf(transition).map((one) => ['from', one] as const), ['to', transition.to] as const];
  for (const [side, value] of sides) {
    if (keys.has(value)) continue;
    const asLabel = byLabel.get(value.toLowerCase());
    if (asLabel !== undefined) {
      issues.push(make('behavior.transition.compares-label', 'error', {
        entity: transition.entity,
        field: transition.name,
        message: `"${transition.name}" names the ${side} state "${value}", which is the LABEL of the option whose key is `
          + `"${asLabel}".`,
        suggestion: `Use the key: ${side}: "${asLabel}". ${A_STATE_IS_A_KEY} The label is what the office renames and what `
          + 'the translation package replaces; the comparison would work the day it was written and stop with no symptom.',
        howToDeclareException: 'None.',
      }));
      continue;
    }
    issues.push(make('behavior.transition.unknown-state', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" names the ${side} state "${value}", which is not an option of `
        + `"${state.entity}.${state.field}" (${[...keys].join(', ')}).`,
      suggestion: `Add the option to the state, or point ${side} at one that exists. Nothing refuses a value outside the `
        + 'list at write time either — the record would simply hold a state no transition can leave.',
      howToDeclareException: 'None.',
    }));
  }

  return issues;
};

/**
 * A LISTA de origens (#139) é uma passagem só: um botão, um fluxo, um destino. Três formas a desmentem —
 * a chave repetida (alguém quis dizer outra coisa), o destino entre as origens (um laço misturado a uma
 * passagem: o fluxo gravaria o estado em que o registro já está, e o laço tem freio próprio, que a
 * lista não teria) e a decisão, que é o desfecho da aprovação de UM estado.
 */
const originIssues = (transition: BehaviorTransition): DomainIssue[] => {
  const listed = transition.from;
  if (typeof listed === 'string') return [];
  const origins = originsOf(transition);
  const problems: string[] = [];
  const repeated = [...new Set(listed.filter((one, index) => listed.indexOf(one) !== index))];
  if (repeated.length > 0) problems.push(`it names ${repeated.map((one) => `"${one}"`).join(', ')} more than once`);
  if (origins.length > 1 && origins.includes(transition.to)) {
    problems.push(`"${transition.to}" is both an origin and the destination — staying put is a self-loop of its own (from equal to to)`);
  }
  if (origins.length > 1 && transition.trigger.kind === 'decision') {
    problems.push('a decision follows the approval of ONE state — one transition per approval');
  }
  if (problems.length === 0) return [];
  return [make('behavior.transition.origins-invalid', 'error', {
    entity: transition.entity,
    field: transition.name,
    message: `The "from" list of "${transition.name}" is one passage, and ${problems.join('; ')}.`,
    suggestion: 'from: ["todo", "doing"] — distinct keys, none of them the destination: the same gesture, the same '
      + 'destination, leaving any of them.',
    howToDeclareException: 'None.',
  })];
};

/**
 * O laço. Um efeito que grava na entidade que disparou o gatilho reescreve o documento, e a escrita
 * republica o evento — a não ser que a condição do fluxo tenha deixado de casar. Com `from`
 * diferente de `to`, ela deixou: a gravação move o estado e a comparação com `from` fica falsa. Com
 * `from` igual a `to`, não há nada para pará-la, e o único freio possível é uma condição que fale do
 * campo gravado.
 */
const loopIssues = (transition: BehaviorTransition): DomainIssue[] => {
  if (transition.trigger.kind !== 'entity-event' || !isSelfLoop(transition)) return [];

  const written = transition.effects
    .filter((effect) => effectEntity(effect, transition) === transition.entity && effect.field !== undefined
      && effect.kind !== 'total')
    .map((effect) => effect.field as string);
  if (written.length === 0) return [];

  const guarded = new Set(transition.guard === undefined ? [] : rootTokens(transition.guard.expression));
  const unguarded = written.filter((field) => !guarded.has(field));
  if (unguarded.length === 0) return [];

  return [make('behavior.effect.self-trigger-loop', 'error', {
    entity: transition.entity,
    field: transition.name,
    message: `"${transition.name}" fires on every save of "${transition.entity}" and writes `
      + `${unguarded.map((one) => `"${one}"`).join(', ')} back into it, leaving the state where it was. The write `
      + 'republishes the event, the condition still matches, and it runs again — for as long as the value keeps changing.',
    suggestion: 'Two ways out, and both are declarations. Either the transition MOVES the state (from different from to), '
      + 'so the condition stops matching after the write; or the guard names the field being written, so the second pass '
      + 'writes the same value and the platform stops publishing — it does not publish when the document did not change. '
      + 'That is exactly why recomputing an aggregate is safe: it is idempotent and writes nothing when nothing moved.',
    howToDeclareException: 'None that is declarable. "It converges in practice" is not a property the platform can check, '
      + 'and a runaway cascade shows up as cost, not as an error.',
  })];
};

const totalIssues = (
  transition: BehaviorTransition,
  effect: BehaviorEffect,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): DomainIssue[] => {
  if (effect.kind !== 'total') return [];
  const target = effectEntity(effect, transition);
  const field = effect.field;
  const declared = field === undefined ? undefined : handles.get(target)?.fields.get(field);

  const wrong = effect.value !== undefined
    || effect.aggregation === undefined
    || (declared !== undefined && !declared.isAggregate);
  if (!wrong) return [];

  return [make('behavior.effect.total-not-an-aggregation', 'error', {
    entity: target,
    field: field ?? transition.name,
    message: effect.value !== undefined
      ? `"${transition.name}" totals ${field === undefined ? 'a field' : `"${field}"`} with an expression. An expression `
        + 'sees only the record it is on — no child at all — so it returns zero, once, and never moves again.'
      : `"${transition.name}" totals ${field === undefined ? 'a field' : `"${field}"`} as an effect of the transition, and `
        + 'a total is not something a passage does.',
    suggestion: 'Declare the field as derived from children with the aggregate — { semanticType: "derived", '
      + 'derivedFrom: "children", aggregation: { from, via, op, field } } — and the kernel recomputes it on every write '
      + 'to a child, whoever caused it. No step, no transition, and it stays right when a child is edited outside this flow.',
    howToDeclareException: 'None. This is the same limit the domain model already refuses: compute and aggregation are '
      + 'two mechanisms and neither substitutes the other.',
  })];
};

/**
 * A espera só existe onde o motor consegue pausar: numa execução que nasceu do barramento de eventos (uma
 * gravação, uma data) e no nível principal do fluxo. O botão aguarda a resposta; o relógio roda os efeitos
 * dentro do laço sobre os registros.
 */
const waitIssues = (transition: BehaviorTransition): DomainIssue[] => transition.effects
  .filter((effect) => effect.kind === 'wait')
  .flatMap((effect): DomainIssue[] => {
    const at = { entity: transition.entity, field: transition.name };
    if (transition.trigger.kind === 'user-action' || transition.trigger.kind === 'schedule') {
      const person = transition.trigger.kind === 'user-action';
      return [make('behavior.effect.wait-unsupported', 'error', {
        ...at,
        message: `"${transition.name}" waits, and it is triggered by ${person
          ? 'a person: the button waits for the answer, and cannot wait for a pause'
          : 'a clock: its effects run inside the loop over the records, and a wait only pauses at the top level'}.`,
        suggestion: person
          ? 'Split it: the gesture does the passage, and a second transition triggered by the save (entity-event) '
            + 'waits and does the rest. Or, if the later effects depend on a date of the record, a date-reached trigger.'
          : 'If the effect is about a date of each record ("two days after it was invoiced"), use a date-reached '
            + 'trigger with an offset instead of a schedule plus a wait.',
        howToDeclareException: 'None. The engine refuses the pause there, mid-execution.',
      })];
    }
    if (transition.trigger.kind === 'decision' || transition.trigger.kind === 'timeout') {
      return [make('behavior.effect.wait-unsupported', 'error', {
        ...at,
        message: `"${transition.name}" waits, and it is triggered by ${triggeredBy(transition.trigger)}: its effects run in a `
          + 'branch after the pause that already happened, and a wait only pauses at the top level.',
        suggestion: 'Move the wait to a transition triggered by the save that this passage makes (entity-event), or use a '
          + 'timeout transition out of the state it leads to.',
        howToDeclareException: 'None. The engine refuses the pause inside a branch.',
      })];
    }
    if (parseDelayDuration(effect.duration) === null) {
      return [make('behavior.effect.wait-invalid', 'error', {
        ...at,
        message: `"${transition.name}" waits "${effect.duration ?? ''}", which is not a duration like 30m, 4h or 2d (at most `
          + `${MAX_DELAY_DAYS} days).`,
        suggestion: '{ kind: "wait", duration: "2d" } — and remember the effects after it see the record as it was at the '
          + 'passage. When they depend on the state NOW ("if it is still open"), the rule is a date-reached trigger.',
        howToDeclareException: 'None.',
      })];
    }
    return [];
  });

/**
 * O documento é gerado sobre o registro DA TRANSIÇÃO: o modelo de documento nomeia a tela, e o passo
 * recusa um registro de outra. Numa exclusão não sobra registro em que anexar.
 */
const documentIssues = (transition: BehaviorTransition): DomainIssue[] => transition.effects
  .filter((effect) => effect.kind === 'generate-document')
  .flatMap((effect): DomainIssue[] => {
    const at = { entity: transition.entity, field: transition.name };
    const deleted = transition.trigger.kind === 'entity-event' && transition.trigger.event === 'deleted';
    if (deleted || (effect.entity !== undefined && effect.entity !== transition.entity)) {
      return [make('behavior.effect.document-unsupported', 'error', {
        ...at,
        message: deleted
          ? `"${transition.name}" generates a document when the record is deleted: there is no record left to attach it to.`
          : `"${transition.name}" generates a document for "${effect.entity}", and the template only fills a record of `
            + `"${transition.entity}" — the model has no way to say WHICH "${effect.entity}".`,
        suggestion: deleted
          ? 'Generate it on the passage before the delete, or on the save that leads to it.'
          : `Declare the effect on a transition of "${effect.entity}" (the one that should carry the file).`,
        howToDeclareException: 'None.',
      })];
    }
    const outputInvalid = effect.output !== undefined && !DOCUMENT_EFFECT_OUTPUTS.includes(effect.output);
    if (effect.template === undefined || effect.template.trim() === '' || outputInvalid) {
      return [make('behavior.effect.document-invalid', 'error', {
        ...at,
        message: outputInvalid
          ? `"${transition.name}" asks for a "${effect.output}" document; the step produces ${DOCUMENT_EFFECT_OUTPUTS.join(' or ')}.`
          : `"${transition.name}" generates a document without saying which template.`,
        suggestion: `{ kind: "generate-document", template: "<template key>", output: "${DOCUMENT_EFFECT_OUTPUTS[0] ?? 'pdf'}" } — `
          + 'the template is declared with documentTemplateContribution on the screen of the entity.',
        howToDeclareException: 'None.',
      })];
    }
    return [];
  });

/**
 * O caminho de volta: as transições da entidade que levam de `to` de novo a `from`, em ordem, para a
 * mensagem dizer qual desfaz a passagem. Vazio = não há. Laço declarado não leva a lugar nenhum.
 */
const wayBack = (behavior: BehaviorModel, transition: BehaviorTransition): { path: string[]; reaches: string } => {
  const moves = behavior.transitions.filter((one) => one.entity === transition.entity && !isSelfLoop(one));
  const targets = new Set(originsOf(transition));
  // Por estado alcançado, a transição que chegou nele e o estado de onde ela partiu — com várias
  // origens, a transição sozinha não diz de qual delas veio.
  const previous = new Map<string, { move: BehaviorTransition; leftFrom: string }>();
  const queue = [transition.to];
  const seen = new Set([transition.to]);
  while (queue.length > 0) {
    const from = queue.shift() as string;
    for (const move of moves.filter((one) => originsOf(one).includes(from) && !seen.has(one.to))) {
      seen.add(move.to);
      previous.set(move.to, { move, leftFrom: from });
      if (targets.has(move.to)) {
        const path: string[] = [];
        for (let at: string | undefined = move.to; at !== undefined && at !== transition.to;) {
          const step = previous.get(at);
          if (step === undefined) break;
          path.unshift(step.move.name);
          at = step.leftFrom;
        }
        return { path, reaches: move.to };
      }
      queue.push(move.to);
    }
  }
  return { path: [], reaches: '' };
};

/**
 * A PASSAGEM QUE NÃO SE DESFAZ. A ação já sabe perguntar (`confirmMessage`) e se desenhar como
 * destrutiva (`danger`); o modelo não sabia dizer nenhum dos dois, e `terminal` não é a mesma coisa —
 * ele fala do estado, não do gesto. Três recusas, porque cada uma é uma declaração que mente: a
 * pergunta onde ninguém está para responder, o irreversível que dispara sem perguntar, e o irreversível
 * que uma outra transição desfaz.
 */
const irreversibleIssues = (behavior: BehaviorModel, transition: BehaviorTransition): DomainIssue[] => {
  const at = { entity: transition.entity, field: transition.name };
  const asks = transition.irreversible === true || transition.confirm !== undefined;
  if (!asks) return [];
  if (transition.trigger.kind !== 'user-action') {
    return [make('behavior.transition.confirmation-not-a-gesture', 'error', {
      ...at,
      message: `"${transition.name}" ${transition.irreversible === true ? 'is irreversible' : 'asks for confirmation'}, and it `
        + `is triggered by ${triggeredBy(transition.trigger)}: there is no `
        + 'button and nobody to answer the question.',
      suggestion: 'Put the confirmation on the gesture that leads here — the user-action transition a person presses. A '
        + 'passage nobody fires cannot ask anyone.',
      howToDeclareException: 'None.',
    })];
  }
  const issues: DomainIssue[] = [];
  if (transition.irreversible === true && transition.confirm === undefined) {
    issues.push(make('behavior.transition.irreversible-without-confirmation', 'error', {
      ...at,
      message: `"${transition.name}" cannot be undone and the button would fire without asking.`,
      suggestion: 'Give it `confirm`: the question a person answers before it fires, in English — '
        + '"Finish this class? This cannot be undone."',
      howToDeclareException: 'None. Irreversible is exactly the case where asking is not optional.',
    }));
  }
  // Um laço declarado não muda o estado, e o que ele faz pode não ter volta mesmo assim (um envio).
  const { path, reaches } = transition.irreversible === true && !isSelfLoop(transition)
    ? wayBack(behavior, transition)
    : { path: [], reaches: '' };
  if (path.length > 0) {
    issues.push(make('behavior.transition.irreversible-with-way-back', 'error', {
      ...at,
      message: `"${transition.name}" is declared irreversible, and ${path.map((one) => `"${one}"`).join(' then ')} `
        + `leads "${transition.entity}" from "${transition.to}" back to "${reaches}".`,
      suggestion: 'Either the passage can be undone — drop `irreversible` and keep `confirm` if it should still ask — or '
        + 'the way back is wrong and the transition that offers it goes.',
      howToDeclareException: 'None. A passage with a way back is not irreversible, and the button would say otherwise.',
    }));
  }
  return issues;
};

/**
 * O REGISTRO QUE CONGELA e a transição que ainda o move. Depois da janela, toda escrita é recusada —
 * inclusive o `upsert` do fluxo (`runWorkflowUpsert`) —, e a transição que um botão, um relógio ou uma
 * data dispara pode chegar quando a janela já fechou: o fluxo falha, e só o histórico de execuções diz.
 *
 * É aviso, não erro, porque a hora em que o gesto acontece não está no modelo: "confirmar no mesmo
 * dia" é legítimo. O gatilho de gravação fica de fora — a gravação que o dispara já passou pela janela.
 * O agregado e o anexo também: a janela não os recusa.
 */
const editWindowIssues = (
  transition: BehaviorTransition,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): DomainIssue[] => {
  // O fluxo de acompanhamento roda depois, sobre registros que podem ter nascido muito antes: congelados,
  // seja qual for o gatilho da transição.
  const fanOut = transition.effects.filter(isFanOut).flatMap((effect): DomainIssue[] => {
    const handle = handles.get(effectEntity(effect, transition));
    const removes = effect.kind === 'delete-record';
    if (handle?.editWindow === undefined || (removes && handle.editWindow.delete !== true)) return [];
    return [make('behavior.transition.writes-after-edit-window', 'warning', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" ${removes ? 'deletes' : 'updates'} every "${handle.name}" of the record through `
        + `"${effect.via}", and those records freeze ${handle.editWindow.minutes} minute(s) after they are created`
        + `${removes ? ', deletes included' : ''}. The follow-up workflow reaches the old ones too, and each `
        + `${removes ? 'delete' : 'write'} past its window is refused.`,
      suggestion: 'If only fresh records are meant, narrow them; if all of them are, the state does not belong on a '
        + 'record that freezes — put it on a record of its own, or drop the window.',
      howToDeclareException: 'None needed when every record reached is still inside its window.',
    })];
  });
  // O registro APONTADO nasceu antes da transição, e congela seja qual for o gatilho dela — até a gravação
  // que a dispara é a de outro registro.
  const pointed = transition.effects.filter(writesThroughReference).flatMap((effect): DomainIssue[] => {
    const handle = handles.get(effectEntity(effect, transition));
    if (handle?.editWindow === undefined) return [];
    return [make('behavior.transition.writes-after-edit-window', 'warning', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" writes "${effect.field ?? 'a field'}" of the "${handle.name}" it points at through `
        + `"${effect.through ?? ''}", and that record froze ${handle.editWindow.minutes} minute(s) after it was created — `
        + 'long before this passage, as a rule. Past its window the write is refused, and the passage fails with it.',
      suggestion: 'If the record pointed at is always fresh, keep it. Otherwise what changes does not belong on a record '
        + 'that freezes: put it on a record of its own, or drop the window.',
      howToDeclareException: 'None needed when the record pointed at is still inside its window.',
    })];
  });
  if (transition.trigger.kind === 'entity-event') return [...fanOut, ...pointed];
  const written = new Map<BehaviorEntityHandle, string[]>();
  const writes = (entity: string, what: string): void => {
    const handle = handles.get(entity);
    if (handle?.editWindow === undefined) return;
    written.set(handle, [...(written.get(handle) ?? []), what]);
  };
  if (!isSelfLoop(transition)) writes(transition.entity, `its state ("${transition.to}")`);
  for (const effect of transition.effects) {
    const target = effectEntity(effect, transition);
    if ((effect.kind === 'set-field' || effect.kind === 'update-record') && !isFanOut(effect) && effect.through === undefined) {
      writes(target, `"${effect.field ?? 'a field'}"`);
    }
    if (effect.kind === 'delete-record' && handles.get(target)?.editWindow?.delete === true) writes(target, 'the record itself (delete)');
  }
  const by = triggeredBy(transition.trigger);
  return [...fanOut, ...pointed, ...[...written.entries()].map(([handle, what]) => make('behavior.transition.writes-after-edit-window', 'warning', {
    entity: transition.entity,
    field: transition.name,
    message: `"${transition.name}" is fired by ${by} and writes ${what.join(', ')} of "${handle.name}", whose records freeze `
      + `${handle.editWindow?.minutes ?? 0} minute(s) after they are created. Once the window closes the write is refused — `
      + 'by the flow too — and the passage fails.',
    suggestion: 'If the passage belongs inside the window, say so to whoever presses it, and keep it. If it happens later, '
      + 'the state does not belong on the frozen record: put what changes on a record of its own, or drop the window.',
    howToDeclareException: 'None needed when the passage really happens inside the window — this is the warning that it '
      + 'stops working afterwards.',
  }))];
};

/** Um literal do vocabulário de expressão: texto entre aspas, número, verdadeiro ou falso. */
const isLiteral = (value: string): boolean =>
  /^"(?:[^"\\]|\\.)*"$|^'(?:[^'\\]|\\.)*'$/.test(value) || /^-?\d+(\.\d+)?$/.test(value) || value === 'true' || value === 'false';

/**
 * OS registros de uma relação. O `via` é o que responde "quais", e ele só responde se for um
 * relacionamento DECLARADO da entidade alcançada para a da transição: uma referência que o modelo não
 * declara é um campo de texto com cara de vínculo. O `where` só recorta por igualdade — é o que desce ao
 * banco e pagina pelo id sem índice composto. O valor é literal: dentro do laço, nem o registro da
 * transição nem o alcançado estão no escopo de uma expressão que o modelo escreveu para outro lugar.
 *
 * A EXCLUSÃO é mais estreita que a atualização, porque não tem volta: só o filho que o registro possui
 * (`composition`) — o associado existe por si, e o gesto dele é desvincular —, e o gesto de uma pessoa
 * pergunta antes. Ela é a única que segue a exclusão do pai: é a cascata, que `onDelete` não tem.
 */
const fanOutIssues = (
  transition: BehaviorTransition,
  behavior: BehaviorModel,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
  relationships: readonly DomainRelationship[],
): DomainIssue[] => transition.effects.flatMap((effect): DomainIssue[] => {
  if (!isFanOut(effect)) return [];
  const target = effectEntity(effect, transition);
  const handle = handles.get(target);
  if (handle === undefined) return [];
  const own = handles.get(transition.entity);
  const removes = effect.kind === 'delete-record';
  const onDelete = transition.trigger.kind === 'entity-event' && transition.trigger.event === 'deleted';
  const problems: string[] = [];

  const declared = relationships.map(canonicalRelationship).find((one) =>
    handles.get(one.sourceEntity) === handle && handles.get(one.targetEntity) === own && one.sourceField === effect.via);
  if (declared === undefined) {
    problems.push(`"${effect.via}" is not a declared relationship from "${handle.name}" to "${transition.entity}" — the `
      + 'reference that says which records are this one\'s');
  } else if (removes && declared.ownership !== 'composition') {
    problems.push(`"${handle.name}" is associated with "${transition.entity}", not owned by it: it exists on its own, and `
      + `only a composition child goes with its parent. To detach them, update "${effect.via}" to "" instead`);
  }
  const state = behavior.states.find((one) => handles.get(one.entity) === handle);
  for (const [field, value] of Object.entries(effect.where ?? {})) {
    if (handle.fields.size > 0 && !handle.fields.has(field)) problems.push(`"where" names "${field}", which "${handle.name}" does not have`);
    else if (state?.field === field && !state.options.some((one) => one.key === value)) {
      problems.push(`"where" asks for ${field} "${String(value)}", which is not one of its keys (${state.options.map((one) => one.key).join(', ')})`);
    }
  }
  if (removes) {
    if (effect.field !== undefined || effect.value !== undefined) problems.push('a delete writes nothing, and it carries a field or a value');
    if (transition.trigger.kind === 'user-action' && transition.confirm === undefined) {
      problems.push('a person presses it and nothing asks before the records are deleted — declare `confirm`');
    }
  } else if (effect.field === undefined || effect.value === undefined) problems.push('it says no field and value to write');
  else if (!isLiteral(effect.value)) {
    problems.push(`the value "${effect.value}" is an expression; inside the loop only a literal is in scope — "completed", 0, true`);
  }
  if (onDelete) {
    if (!removes) problems.push('the trigger is a delete, so there is no save into "to" to follow — only a delete follows it');
  } else if (isSelfLoop(transition)) problems.push('the passage does not move the state, so there is no save into "to" to follow');
  if (problems.length === 0) return [];
  return [make('behavior.effect.fan-out-invalid', 'error', {
    entity: transition.entity,
    field: transition.name,
    message: `"${transition.name}" ${removes ? 'deletes' : 'updates'} the "${handle.name}" records of "${transition.entity}" `
      + `through "${effect.via}", and ${problems.join('; ')}.`,
    suggestion: removes
      ? `{ kind: "delete-record", entity: "${handle.name}", via: "<the reference field of ${handle.name} that points at `
        + `${transition.entity}>", where: { <field>: <fixed value> } } — ${handle.name} declared as a composition child of `
        + `${transition.entity}, on a passage that moves the state (with \`confirm\` when a person presses it) or on the `
        + `delete of ${transition.entity}. It becomes a follow-up workflow that removes every one of them.`
      : `{ kind: "update-record", entity: "${handle.name}", via: "<the reference field of ${handle.name} that points at `
        + `${transition.entity}>", where: { <field>: <fixed value> }, field: "<field>", value: "<a literal>" } on a passage `
        + 'that moves the state. It becomes a follow-up workflow that pages through every one of them.',
    howToDeclareException: 'None that the model can express. Anything else is a workflow written by hand.',
  })];
});

/**
 * O registro APONTADO. O `through` é um caminho de referências SIMPLES declaradas, que sai do registro da
 * transição e termina num registro da entidade do efeito: o id está no registro em mãos, e por isso não há
 * consulta, teto nem pausa — a gravação cabe no próprio fluxo, inclusive no do botão.
 *
 * O que recusa, e por quê: um trecho que o modelo não declara é texto com cara de vínculo; um `multi` é
 * uma lista de registros (o trabalho do `via`, ou de uma entidade de junção); uma lista de opções guarda
 * uma CHAVE, não um id; um caminho mais longo que a hidratação lê sai vazio. Sem registro de partida — o
 * relógio, que não traz nenhum, e a exclusão, que o levou — não há o que ler. Na exclusão a imagem anterior
 * ainda guarda os ids, e isso pode ser liberado um dia, de propósito.
 *
 * O valor é expressão sobre o registro da transição (ou a resposta do gesto): ele roda no fluxo dela, ao
 * contrário do laço do `via`.
 */
const throughIssues = (
  transition: BehaviorTransition,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
  relationships: readonly DomainRelationship[],
): DomainIssue[] => transition.effects.flatMap((effect): DomainIssue[] => {
  if (effect.through === undefined) return [];
  const own = handles.get(transition.entity);
  const target = handles.get(effectEntity(effect, transition));
  if (own === undefined || target === undefined) return [];
  const problems: string[] = [];
  const optional: string[] = [];
  const trigger = transition.trigger;

  if (effect.kind !== 'update-record') {
    problems.push(`only an update-record writes through a reference, and this is a ${effect.kind}`);
  }
  if (effect.via !== undefined) problems.push('it says both `via` and `through` — one is "the records that point here", the other "the record this points at"');
  if (trigger.kind === 'schedule') problems.push('a clock carries no record to read the reference from');
  if (trigger.kind === 'entity-event' && trigger.event === 'deleted') problems.push('on a delete the record is gone');

  const hops = effect.through.split('.').map((one) => one.trim());
  const limit = maxThroughHops(trigger);
  if (hops.some((one) => one === '')) problems.push(`"${effect.through}" has an empty segment`);
  else if (hops.length > limit) {
    problems.push(`"${effect.through}" has ${hops.length} hops, and the engine reads at most ${limit} here`
      + `${trigger.kind === 'user-action' ? ' — on a button the record itself, in recordId, is one of them' : ''}`);
  } else {
    let current: BehaviorEntityHandle = own;
    let walked = true;
    for (const hop of hops) {
      const declared = relationships.map(canonicalRelationship)
        .find((one) => handles.get(one.sourceEntity) === current && one.sourceField === hop);
      if (declared === undefined) {
        problems.push(`"${hop}" is not a declared relationship of "${current.name}"`);
        walked = false;
        break;
      }
      if (declared.storage === 'association' || declared.type === 'many-to-many') {
        problems.push(`"${current.name}.${hop}" holds a list of records — "every one of them" is \`via\` from their side, or a junction entity`);
        walked = false;
        break;
      }
      if (declared.storage === 'lookup') {
        problems.push(`"${current.name}.${hop}" holds an option key of a list, not the id of a record`);
        walked = false;
        break;
      }
      const next = handles.get(declared.targetEntity);
      if (next === undefined) {
        walked = false;
        break;
      }
      if (declared.required !== true) optional.push(`${current.name}.${hop}`);
      current = next;
    }
    if (walked && current !== target) {
      problems.push(`"${effect.through}" ends at "${current.name}", not at "${target.name}"`);
    }
  }

  if (effect.kind === 'update-record') {
    if (effect.field === undefined || effect.value === undefined) problems.push('it says no field and value to write');
    else if (target.fields.size > 0 && !target.fields.has(effect.field)) {
      problems.push(`"${target.name}" has no field "${effect.field}"`);
    } else if (own.fields.size > 0) {
      const asks = new Set((transition.asks ?? []).map((one) => one.key));
      // O parser, e não o `rootTokens`: ele sabe que `and`, `or` e `not` são operadores, não campos.
      const unknown = extractFieldExpressionDependencies(effect.value)
        .filter((name) => !SCOPE_TOKENS.has(name) && !own.fields.has(name) && !own.denormKeys.has(name) && !asks.has(name));
      if (unknown.length > 0) {
        problems.push(`the value reads ${[...new Set(unknown)].map((one) => `"${one}"`).join(', ')}, which is neither a `
          + `field of "${own.name}" nor an answer of the gesture`);
      }
    }
  }

  if (problems.length > 0) {
    return [make('behavior.effect.through-invalid', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" writes the "${target.name}" that "${transition.entity}" points at through `
        + `"${effect.through}", and ${problems.join('; ')}.`,
      suggestion: `{ kind: "update-record", entity: "${target.name}", through: "<the reference field of ${transition.entity} `
        + `that holds the id of a ${target.name}, or a path of single references ending there>", field: "<a field of `
        + `${target.name}>", value: "<an expression over ${transition.entity}>" } on a passage that has a record in hand — a `
        + 'button, a save, a date, a decision or a timeout. It becomes steps of the transition\'s own flow.',
      howToDeclareException: 'None that the model can express. Anything else is a workflow written by hand.',
    })];
  }
  if (optional.length === 0) return [];
  return [make('behavior.effect.through-optional', 'warning', {
    entity: transition.entity,
    field: transition.name,
    message: `"${transition.name}" writes "${effect.field ?? ''}" of the "${target.name}" it points at through `
      + `"${effect.through}", and ${optional.map((one) => `"${one}"`).join(', ')} may be empty. Then there is no record `
      + 'to write: the flow skips the write, and the passage happens without it.',
    suggestion: 'If the passage must not happen without that record, make the reference required, or guard the passage '
      + `on it ({ guard: { expression: "not isEmpty(${effect.through})" } }).`,
    howToDeclareException: 'None needed when the passage is fine without the write — this is the warning that it happens.',
  })];
});

const ASK_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * O que o gesto PERGUNTA. A resposta vira parâmetro do fluxo, lido como `event.<chave>` ao lado de
 * `event.recordId` — e é por isso que a chave não pode ser um campo da entidade: no efeito, `reason`
 * escrito no escopo do registro seria a resposta ou o campo, e o plano teria de adivinhar. Só um gesto
 * de pessoa tem formulário; uma pergunta que nenhum efeito nem guarda lê é trabalho jogado fora.
 */
const askIssues = (
  transition: BehaviorTransition,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): DomainIssue[] => {
  const asks = transition.asks ?? [];
  if (asks.length === 0) return [];
  const at = { entity: transition.entity, field: transition.name };
  const own = handles.get(transition.entity);
  const problems: string[] = [];
  if (transition.trigger.kind !== 'user-action') {
    problems.push(`it is triggered by ${triggeredBy(transition.trigger)}, and `
      + 'there is no form and nobody to answer');
  }
  const seen = new Set<string>();
  for (const ask of asks) {
    if (!ASK_KEY_PATTERN.test(ask.key)) problems.push(`"${ask.key}" is not an identifier`);
    else if (seen.has(ask.key)) problems.push(`"${ask.key}" is asked twice`);
    else if ((ACTION_SYSTEM_PARAMETER_KEYS as readonly string[]).includes(ask.key)) {
      problems.push(`"${ask.key}" is a parameter every action already sends (${ACTION_SYSTEM_PARAMETER_KEYS.join(', ')})`);
    } else if (own?.fields.has(ask.key) === true) {
      problems.push(`"${ask.key}" is a field of "${own.name}", so an effect could not tell the answer from the field`);
    }
    seen.add(ask.key);
    if (ask.label.trim() === '') problems.push(`"${ask.key}" has no label for the form`);
    if (ask.type === 'option' && (ask.lookup === undefined || !handles.has(ask.lookup))) {
      problems.push(`"${ask.key}" is an option with ${ask.lookup === undefined ? 'no list' : `"${ask.lookup}", which is not a list here`}`);
    }
    if (ask.type === 'reference' && (ask.target === undefined || !handles.has(ask.target))) {
      problems.push(`"${ask.key}" is a reference to ${ask.target === undefined ? 'nothing' : `"${ask.target}", which is not an entity here`}`);
    }
  }
  if (problems.length > 0) {
    return [make('behavior.transition.ask-invalid', 'error', {
      ...at,
      message: `"${transition.name}" asks the person before it fires, and ${problems.join('; ')}.`,
      suggestion: 'asks: [{ key: "reason", label: "Reason", type: "text", required: true }] on a user-action transition, '
        + 'with a key that is not a field of the entity — an effect then reads the answer as `reason`. An option names a '
        + 'list of the model (`lookup`); a reference names an entity (`target`).',
      howToDeclareException: 'None. A question nobody can answer, or that cannot be told apart from a field, is not a question.',
    })];
  }
  const read = new Set([
    ...transition.effects.flatMap((effect) => (effect.value === undefined ? [] : extractFieldExpressionDependencies(effect.value))),
    ...(transition.guard === undefined ? [] : extractFieldExpressionDependencies(transition.guard.expression)),
  ]);
  return asks.filter((ask) => !read.has(ask.key)).map((ask) => make('behavior.transition.ask-unused', 'warning', {
    ...at,
    message: `"${transition.name}" asks for "${ask.key}", and no effect value and no guard of it reads the answer: the `
      + 'person fills the form and nothing happens with it.',
    suggestion: `Write it somewhere — { kind: "set-field", field: "<a field>", value: "${ask.key}" } — or drop the question.`,
    howToDeclareException: 'None needed when the flow is written to use it by hand; this is the warning that the model does not say so.',
  }));
};

/**
 * O PORTAL. O convite e a revogação valem sobre o registro da transição — o sujeito é a própria tela
 * (`subject: 'self'`), a única em que `invites.automation` é lido —, e o endereço vem de um texto que a
 * pessoa digitou nele: uma referência, uma lista ou um número nunca é um e-mail. Convidar na exclusão
 * não tem registro a que dar acesso; revogar tem, porque tirar acesso não precisa do registro.
 *
 * O que o modelo NÃO diz é o que sai do escritório: a declaração `portal` da tela é decisão de
 * exposição, devolvida pelo plano como decisão humana.
 */
const portalIssues = (
  transition: BehaviorTransition,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): DomainIssue[] => transition.effects
  .filter((effect) => effect.kind === 'portal-invite' || effect.kind === 'portal-revoke')
  .flatMap((effect): DomainIssue[] => {
    const invites = effect.kind === 'portal-invite';
    const own = handles.get(transition.entity);
    const target = handles.get(effectEntity(effect, transition));
    if (own === undefined || target === undefined) return [];
    const problems: string[] = [];
    if (target !== own) {
      problems.push(`it names "${target.name}", and the guest is always invited to the record of the transition`);
    } else if (effect.field === undefined) {
      problems.push('it names no field with the guest\'s address');
    } else if (own.fields.size > 0 && !own.fields.has(effect.field)) {
      problems.push(`"${effect.field}" is not a field of "${own.name}"`);
    } else if (own.fields.get(effect.field)?.plainText === false) {
      problems.push(`"${effect.field}" is not a plain text field, so it cannot hold an e-mail address`);
    }
    if (!invites && effect.role !== undefined) problems.push('a revoke takes no role — it takes the access away, whatever the role');
    if (invites && effect.role !== undefined && !isValidPortalRole(effect.role)) {
      problems.push(`the role "${effect.role}" is not a key (lowercase letters, digits and _ . -, up to ${PORTAL_ROLE_MAX_LENGTH})`);
    }
    if (invites && transition.trigger.kind === 'entity-event' && transition.trigger.event === 'deleted') {
      problems.push('the trigger is a delete, and there is no record left to invite anyone to');
    }
    if (problems.length === 0) return [];
    return [make('behavior.effect.portal-invalid', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" ${invites ? 'invites a guest to' : 'revokes a guest\'s access to'} the portal, and `
        + `${problems.join('; ')}.`,
      suggestion: invites
        ? `{ kind: "portal-invite", field: "<the text field of ${transition.entity} with the address>", role: "<a key>" } `
          + 'on a passage of the record the guest follows — not on its delete.'
        : `{ kind: "portal-revoke", field: "<the text field of ${transition.entity} with the address>" } — on any passage, `
          + 'the delete included.',
      howToDeclareException: 'None that the model can express. An address kept on another record is a workflow written by hand.',
    })];
  });

/**
 * A notificação sem texto. O passo `notify` exige título e corpo, e o modelo era mudo sobre os dois:
 * o plano dizia "notifica" e o autor inventava a frase — fora do catálogo, e sem ninguém conferir.
 */
const notifyIssues = (transition: BehaviorTransition): DomainIssue[] => transition.effects
  .filter((effect) => effect.kind === 'notify' && (effect.title === undefined || effect.message === undefined))
  .map((effect) => make('behavior.effect.notify-text-missing', 'error', {
    entity: transition.entity,
    field: transition.name,
    message: `"${transition.name}" notifies with no ${effect.title === undefined && effect.message === undefined
      ? 'title and no body' : effect.title === undefined ? 'title' : 'body'}. The notification step requires both, and `
      + 'they are what the recipient reads.',
    suggestion: '{ kind: "notify", title: "Enrollment withdrawn", message: "The enrollment was withdrawn." } — in '
      + 'English. In an extension the plan turns both into message references and puts the text in the en bundle.',
    howToDeclareException: 'None. A notification nobody can read is not a notification.',
  }));

/**
 * Os efeitos que ALTERAM ou EXCLUEM um registro que já existe. `create-record` fica de fora: ele
 * nasce um registro novo, e não há qual escolher.
 */
const EXISTING_RECORD_EFFECTS: ReadonlySet<BehaviorEffect['kind']> = new Set(['set-field', 'update-record', 'delete-record']);

/**
 * O efeito que altera ou exclui um registro de OUTRA entidade. Os passos `upsert` e `remove`
 * endereçam UM registro, por id, e o modelo não tem como dizer qual: "toda matrícula da turma" é uma
 * consulta, um laço e o filtro pela relação — e a consulta para em `QUERY_MAX_RESULTS`. O plano
 * propunha o passo assim mesmo, e o seletor ficava para quem escreve o `plugin.ts`, sem aviso. Numa
 * exclusão, o seletor errado não tem volta. É a mesma recusa de `generate-document` para outra
 * entidade, e pelo mesmo motivo.
 *
 * A entidade é comparada pelo HANDLE, não pelo texto: o efeito pode citar a própria entidade pelo
 * nome da coleção, e isso não é outra entidade.
 */
const recordSelectorIssues = (
  transition: BehaviorTransition,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): DomainIssue[] => {
  const own = handles.get(transition.entity);
  return transition.effects
    .filter((effect) => EXISTING_RECORD_EFFECTS.has(effect.kind) && !isFanOut(effect) && effect.through === undefined)
    .flatMap((effect): DomainIssue[] => {
      const target = handles.get(effectEntity(effect, transition));
      if (own === undefined || target === undefined || target === own) return [];
      const removes = effect.kind === 'delete-record';
      return [make('behavior.effect.record-unspecified', 'error', {
        entity: transition.entity,
        field: transition.name,
        message: `"${transition.name}" ${removes ? 'deletes' : 'changes'} "${target.name}" records, and the model has no `
          + `way to say WHICH ones. The ${removes ? 'remove' : 'upsert'} step addresses one record by id, so the plan `
          + `would leave the selector to whoever writes the package${removes ? ' — and a delete with the wrong selector '
            + 'cannot be undone' : ''}.`,
        suggestion: `When it is "every ${target.name} of this ${transition.entity}", say so with \`via\`: the reference `
          + `field of ${target.name} that points here${removes ? ' — for a delete, only on a composition child' : ''}. `
          + (removes ? '' : `When it is "the ${target.name} this ${transition.entity} points at", say so with \`through\`: `
            + `the reference field of ${transition.entity} that holds its id — or a path of them, like "domain.registration" `
            + '— as an update-record. ')
          + `Otherwise declare the ${effect.kind} on a transition of "${target.name}" itself, triggered by what happens `
          + 'to it. A number kept over the children is an aggregation on the parent, not an effect.',
        howToDeclareException: 'None. Without `via` or `through`, create-record is the only effect that may name another '
          + 'entity: it creates a new record, so there is none to choose.',
      })];
    });
};

const transitionIssues = (
  behavior: BehaviorModel,
  relationships: readonly DomainRelationship[],
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
  vocabulary: ReadonlySet<string>,
  knownPermissions: ReadonlySet<string>,
): { issues: DomainIssue[]; transitions: MappedTransition[] } => {
  const issues: DomainIssue[] = [];
  const transitions: MappedTransition[] = [];
  const byEntity = new Map(behavior.states.map((one) => [one.entity, one]));

  for (const transition of behavior.transitions) {
    const handle = handles.get(transition.entity);
    if (handle === undefined) {
      issues.push(make('behavior.transition.unknown-entity', 'error', {
        entity: transition.entity,
        field: transition.name,
        message: `"${transition.name}" happens to "${transition.entity}", and nothing models that entity and no `
          + 'collection carries that name here.',
        suggestion: 'Model the entity first. Behavior is declared over a structure that exists — that is the whole order: '
          + 'intent, entities, relationships, then what happens to them.',
        howToDeclareException: 'None.',
      }));
      continue;
    }

    const state = byEntity.get(transition.entity);
    issues.push(...originIssues(transition));
    issues.push(...stateKeyIssues(transition, state));
    issues.push(...permissionIssues(transition, knownPermissions));
    issues.push(...guardIssues(transition, handles, vocabulary));
    issues.push(...loopIssues(transition));
    for (const effect of transition.effects) {
      issues.push(...totalIssues(transition, effect, handles));
      const target = effectEntity(effect, transition);
      if (handles.has(target)) continue;
      issues.push(make('behavior.transition.unknown-entity', 'error', {
        entity: target,
        field: transition.name,
        message: `An effect of "${transition.name}" writes to "${target}", which is neither modelled nor an existing `
          + 'collection.',
        suggestion: 'Model it, or point the effect at the entity that really holds the data.',
        howToDeclareException: 'None.',
      }));
    }

    issues.push(...waitIssues(transition));
    issues.push(...documentIssues(transition));
    issues.push(...recordSelectorIssues(transition, handles));
    issues.push(...notifyIssues(transition));
    issues.push(...portalIssues(transition, handles));
    issues.push(...askIssues(transition, handles));
    issues.push(...irreversibleIssues(behavior, transition));
    issues.push(...editWindowIssues(transition, handles));
    issues.push(...fanOutIssues(transition, behavior, handles, relationships));
    issues.push(...throughIssues(transition, handles, relationships));

    if (transition.trigger.kind === 'date-reached') {
      const declared = [...handle.fields.entries()].filter(([, one]) => one.type === 'date').map(([key]) => key);
      const known = handle.fields.size > 0 ? declared : null;
      const [problem] = dateReachedIssues(
        { field: transition.trigger.field, offset: transition.trigger.offset, at: transition.trigger.at },
        known,
      );
      if (problem) {
        issues.push(make('behavior.transition.date-reached-invalid', 'error', {
          entity: transition.entity,
          field: transition.name,
          message: `"${transition.name}" happens when a date of "${transition.entity}" arrives, and the kernel clock cannot `
            + `watch it: ${problem.code === 'field-not-date'
              ? `"${transition.trigger.field}" is not a date field of the entity`
              : problem.code === 'offset-invalid'
                ? `"${transition.trigger.offset}" is not a whole number of days like -3d, 0d or +1d`
                : problem.code === 'at-invalid' ? `"${transition.trigger.at}" is not a time like 08:00` : 'it names no field'}.`,
          suggestion: `{ kind: "date-reached", field: "<a date field>", offset: "-3d", at: "08:00" } — three days before, `
            + `at 08:00 in the office time zone. Declare the field with type "date"${known && known.length > 0
              ? ` (this entity has: ${known.join(', ')})` : ''}.`,
          howToDeclareException: 'None. A date trigger on a field that is not a date finds no record, and nothing says so.',
        }));
      }
    }

    if (transition.trigger.kind === 'schedule' && scheduleIssues({ cron: transition.trigger.when }).length > 0) {
      issues.push(make('behavior.transition.schedule-invalid', 'error', {
        entity: transition.entity,
        field: transition.name,
        message: `"${transition.name}" is triggered by a clock, and "${transition.trigger.when}" is not a cron expression `
          + `the kernel clock can run — it must have five fields, happen at least once, and not fire more often than every `
          + `${MIN_SCHEDULE_INTERVAL_MINUTES} minutes.`,
        suggestion: 'Write `when` as cron: "0 5 * * *" is every day at 05:00, "0 8 * * MON-FRI" is weekdays at 08:00. It '
          + 'runs in the office time zone, and the workflow it becomes is { eventName: "schedule", schedule: { cron } }.',
        howToDeclareException: 'None. A schedule the clock cannot read never fires, and nothing would say so.',
      }));
    }

    const mapped = mapTransition(transition, state?.field ?? '', handle.collection);
    const followUps = transition.effects.flatMap((effect, index) => {
      const target = handles.get(effectEntity(effect, transition));
      return isFanOut(effect) && target !== undefined
        ? [followUpOf(transition, index, state?.field ?? '', handle.collection, target.collection)]
        : [];
    });
    if (followUps.length > 0) mapped.followUps = followUps;
    const referenceWrites = referenceWritesOf(transition, (entity) => handles.get(entity)?.collection);
    if (referenceWrites.length > 0) mapped.referenceWrites = referenceWrites;
    // A DESCRIÇÃO, e ela é do MECANISMO, não da documentação: onde o fluxo é candidato de uma
    // superfície que escolhe sozinha, a ausência não tem sintoma — instala, roda quando alguém
    // aperta o botão, e desaparece da única lista que o escolheria.
    if (mapped.describable && (transition.description ?? '').trim() === '') {
      issues.push(make('behavior.transition.without-description', 'warning', {
        entity: transition.entity,
        field: transition.name,
        message: `"${transition.name}" becomes a callable flow (\`${mapped.eventName}\`) with no description, and `
          + `${DESCRIPTION_REQUIRED_BECAUSE}.`,
        suggestion: 'Give the transition a `description`: one sentence in business language saying what this passage '
          + 'does ("resolves a ticket that has been answered"). It becomes the flow\'s own description, which is the '
          + 'only text that decision reads — the same standing the workflow description already has as the '
          + 'classification contract of the automation detector.',
        howToDeclareException: 'None that the model can express. If the flow really must never be picked '
          + 'automatically, that is a decision about the INSTALLED flow, and the office turns it off there — leaving '
          + 'the description empty says the same thing by accident, and nothing records that it was on purpose.',
      }));
    }
    transitions.push(mapped);
  }

  return { issues, transitions };
};

// ─── Invariantes ──────────────────────────────────────────────────────────────

/**
 * A METADE QUE FALTAVA. `scope: 'transition'` prometia recusar a passagem e mapeava para o par
 * condição + `exit`; num gatilho `entity-event` esse par não recusa nada, porque
 * `publishWorkflowEventOnEntityChange` é um `onDocumentWritten` — quando o evento existe, a escrita
 * já foi confirmada, e `exit` (que é `halt: true`) interrompe o resto do fluxo, não a gravação.
 *
 * Então o modelo declara qual das duas coisas a regra é, e o detector pega a que foi posta no lugar
 * errado: uma invariante que PRECISA impedir, pendurada num gatilho que só existe depois do fato.
 */
const enforcementIssues = (invariant: BehaviorInvariant, behavior: BehaviorModel): DomainIssue[] => {
  const issues: DomainIssue[] = [];
  const at = { entity: invariant.entity, ...(invariant.field === undefined ? {} : { field: invariant.field }) };

  if (invariant.scope !== 'transition') {
    if (invariant.enforcement === 'blocks' && enforcementOfScope(invariant.scope) === 'reacts') {
      issues.push(make('behavior.invariant.blocks-after-the-fact', 'error', {
        ...at,
        message: `This invariant over "${invariant.entity}" must BLOCK, and its scope is "${invariant.scope}", whose only `
          + 'mechanism is the validate-object STEP. A step runs inside a flow, and a flow starts from a write that is '
          + 'already committed: it reports the record that is wrong and never refuses it.',
        suggestion: 'The write path carries FIELD rules only, and it does refuse — the repository throws before the '
          + 'document is written. Split the rule into the fields it is really about: field '
          + '{ logic: { validate: \'if(<expression>, null, "<message>")\' } }. If it is genuinely about the passage and not the record, '
          + 'declare it scope "transition" over a user-action transition, where the gesture can be refused.',
        howToDeclareException: 'enforcement: "reacts" — and then say so in the message, because "this cannot be saved" '
          + 'and "this was saved and is wrong" are read differently by whoever sees them.',
      }));
    }
    return issues;
  }

  const named = invariant.transition === undefined
    ? undefined
    : behavior.transitions.find((one) => one.name === invariant.transition);

  if (named === undefined) {
    issues.push(make('behavior.invariant.transition-unknown', 'error', {
      ...at,
      message: invariant.transition === undefined
        ? `An invariant over "${invariant.entity}" has scope "transition" and names no transition.`
        : `No transition is called "${invariant.transition}".`,
      suggestion: 'Point `transition` at the `name` of one of them. The name is not decoration: it is what decides '
        + 'WHERE this rule can be enforced, because that is what the trigger decides.',
      howToDeclareException: 'None. A rule about a passage that does not exist is a sentence, not a declaration.',
    }));
  }

  if (invariant.enforcement === undefined) {
    issues.push(make('behavior.invariant.transition-without-enforcement', 'error', {
      ...at,
      message: `This invariant is about the passage${invariant.transition === undefined ? '' : ` "${invariant.transition}"`}`
        + ' and does not say whether it REFUSES it or REACTS to it. The two are different mechanisms, and one of them '
        + 'does not exist on every trigger.',
      suggestion: 'enforcement: "blocks" — the field rule the write path throws on, plus the action that refuses the '
        + 'gesture. Or enforcement: "reacts" — the workflow condition plus an "exit" step, which stops the rest of the '
        + 'flow over a record that is already written. Reading a plan that promises the first and delivers the second '
        + 'is how "the system will not let this happen" becomes "the system noticed afterwards".',
      howToDeclareException: 'None. There is no default that is right in both directions: guessing "blocks" promises '
        + 'what a save trigger cannot do, and guessing "reacts" quietly downgrades a rule someone meant as a barrier.',
    }));
    return issues;
  }

  if (invariant.enforcement === 'blocks' && named !== undefined && named.trigger.kind !== 'user-action') {
    const clock = named.trigger.kind === 'schedule' || named.trigger.kind === 'date-reached';
    issues.push(make('behavior.invariant.blocks-after-the-fact', 'error', {
      ...at,
      message: `"${named.name}" is triggered by ${clock ? 'a clock' : 'a save'}, and this invariant must BLOCK the `
        + `passage. ${clock ? 'A clock looks at records that are already written: it can move them on, never stop them '
        + 'being written.' : 'The event is published by an onDocumentWritten '
        + 'trigger: by the time it exists the document is committed. The condition and the "exit" step stop the rest of '
        + 'the flow; nothing rolls the write back.'}`,
      suggestion: 'Two ways, and both are declarations. Put the rule on the WRITE path — field '
        + '{ logic: { validate: \'if(<expression>, null, "<message>")\' } }, which the repository throws on before the document is '
        + 'written. Or make the passage a gesture: trigger { kind: "user-action", action }, and then the action\'s '
        + 'disabledWhen over `record.<field>` refuses it before anything runs, and the flow\'s own condition sits '
        + 'before the flow\'s own upsert.',
      howToDeclareException: 'enforcement: "reacts", when reacting is really what the rule is for — and then the '
        + 'message has to read like one, because "cannot" and "should not have" are not the same sentence to whoever '
        + 'gets it.',
    }));
  }

  return issues;
};

const invariantIssues = (
  behavior: BehaviorModel,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
  vocabulary: ReadonlySet<string>,
): DomainIssue[] => {
  const issues: DomainIssue[] = [];

  for (const invariant of behavior.invariants) {
    const handle = handles.get(invariant.entity);
    issues.push(...enforcementIssues(invariant, behavior));

    if (invariant.scope === 'collection') {
      // A ÚNICA invariante cujo mecanismo não é expressão: ela aponta para uma chave declarada, e o
      // que se cobra aqui é que a declaração exista. Sem essa cobrança, "não pode haver dois com o
      // mesmo código" voltaria a ser uma frase que passa no gate e não vale em lugar nenhum.
      const declared = handle?.keyNames ?? new Set<string>();
      const named = invariant.key;
      if (named === undefined || !declared.has(named)) {
        issues.push(make('behavior.invariant.uniqueness-undeclared', 'error', {
          entity: invariant.entity,
          message: named === undefined
            ? `An invariant over "${invariant.entity}" has scope "collection" and names no key.`
            : `The invariant names key "${named}", and "${invariant.entity}" does not declare it.`
              + (declared.size > 0 ? ` It declares: ${[...declared].join(', ')}.` : ' It declares none.'),
          suggestion: 'Uniqueness is the one rule here that is DECLARED, never written as an expression: a validate '
            + 'sees one record and cannot query the others. Declare it on the entity — '
            + 'keys: [{ name, kind: "unique", fields: [...] }] — or, when one field is the whole key, `unique: true` '
            + 'on the field, which becomes the key named `field:<key>`. Then point this invariant at that name.',
          howToDeclareException: 'None. A rule that says "unique" and lets duplicates through is worse than no rule, '
            + 'because whoever reads the screen stops checking.',
        }));
      }
      continue;
    }

    if (invariant.scope === 'field' && (invariant.field === undefined || !(handle?.fields.has(invariant.field) ?? true))) {
      issues.push(make('behavior.invariant.field-scope-without-field', 'error', {
        entity: invariant.entity,
        ...(invariant.field === undefined ? {} : { field: invariant.field }),
        message: invariant.field === undefined
          ? `An invariant over "${invariant.entity}" has scope "field" and names no field.`
          : `"${invariant.entity}" has no field "${invariant.field}".`,
        suggestion: 'A field rule lives IN the field — { logic: { validate: \'if(<expression>, null, "<message>")\' } } — so it needs to '
          + 'know which one. A rule about the record as a whole is scope "record", and it becomes a validate-object step.',
        howToDeclareException: 'None.',
      }));
    }

    const foreign = rootTokens(invariant.expression).filter((token) =>
      !SCOPE_TOKENS.has(token)
      && !FUNCTION_NAMES.has(token)
      && !(handle?.fields.has(token) ?? false)
      && !(handle?.denormKeys.has(token) ?? false)
      && vocabulary.has(token));

    if (foreign.length === 0) continue;

    const ownNames = new Set([invariant.entity, handle?.collection].filter((one): one is string => one !== undefined));
    const aboutItself = foreign.some((one) => ownNames.has(one));

    issues.push(make('behavior.invariant.cross-record', 'error', {
      entity: invariant.entity,
      ...(invariant.field === undefined ? {} : { field: invariant.field }),
      message: aboutItself
        ? `This invariant compares "${invariant.entity}" against its own other records — a uniqueness rule — and it is `
          + 'written as an EXPRESSION. No expression here can do it: a field rule and an object validation both see one '
          + 'record and never query.'
        : `This invariant reads ${foreign.map((one) => `"${one}"`).join(', ')}, which is a set of records. A field rule and `
          + 'an object validation both see one record and never query.',
      suggestion: aboutItself
        ? 'Declare it instead of computing it: keys: [{ name, kind: "unique", fields: [...] }] on the entity, or '
          + '`unique: true` on the field when one field is the whole key — and then an invariant with '
          + 'scope: "collection" pointing at that key name. The value is reserved in a document whose id derives from '
          + 'the value, written in the same batch as the record, so two writes at the same instant do not both pass.'
        : 'Query first, then validate: a query step publishes the rows, and the condition or the validate-object step '
          + 'reads its outputs.',
      howToDeclareException: aboutItself
        ? 'None. Do not simulate the comparison — a rule that says "unique" and lets duplicates through is worse than '
          + 'no rule, because whoever reads the screen stops checking. The key is the declaration that holds.'
        : 'Denormalize the value onto the record if it is read this often, and the invariant becomes local.',
    }));
  }

  return issues;
};

// ─── A porta ──────────────────────────────────────────────────────────────────

/**
 * As permissões que JÁ existem sem ninguém declarar nada: as quatro de cada coleção, e as do núcleo.
 * Derivado, para que uma capacidade nova do kernel entre aqui sozinha.
 */
const knownPermissionSet = (model: DomainModel, catalog: DomainCatalog): Set<string> => {
  const permissions = new Set(KERNEL_PERMISSIONS.map((one) => one.id));
  const collections = [
    ...model.entities.map(collectionOfEntity),
    ...catalog.entities.map((one) => one.collection),
  ];
  for (const collection of collections) {
    for (const action of CRUD_ACTIONS) permissions.add(`${collection}.${action}`);
  }
  return permissions;
};

/**
 * A porta ÚNICA do comportamento, chamada de dentro de `validateDomainModel` — não de fora.
 *
 * O gate é UM porque a pergunta é uma: "este modelo está de pé?". Estrutura e comportamento não se
 * validam separado sem que a metade certa passe a responder sobre a metade errada — um estado mora
 * num campo, um efeito grava numa coleção, um total é um campo derivado. Duas tools seriam duas
 * respostas para o mesmo modelo, e a segunda seria chamada por quem se lembrasse dela.
 */
/**
 * A APROVAÇÃO e os desfechos dela. Os desfechos são os do kernel — `approved`, `rejected` e, com prazo,
 * `expired` —, porque o rótulo deles já é traduzido: um desfecho escrito no modelo viraria um botão em
 * inglês para todo escritório. Cada estado com aprovação precisa de pelo menos uma saída por decisão, e
 * cada decisão precisa da aprovação do estado de onde sai.
 */
const approvalIssues = (
  behavior: BehaviorModel,
  knownPermissions: ReadonlySet<string>,
): DomainIssue[] => {
  const issues: DomainIssue[] = [];
  const approvals = behavior.approvals ?? [];
  const seen = new Set<string>();
  for (const approval of approvals) {
    const state = behavior.states.find((one) => one.entity === approval.entity);
    const decisions = behavior.transitions.filter((one) =>
      one.entity === approval.entity && originsOf(one).includes(approval.state) && one.trigger.kind === 'decision');
    const problems: string[] = [];
    const id = `${approval.entity}\u0000${approval.state}`;
    if (state === undefined) problems.push(`"${approval.entity}" has no state`);
    else if (!state.options.some((one) => one.key === approval.state)) {
      problems.push(`"${approval.state}" is not a key of its state (${state.options.map((one) => one.key).join(', ')})`);
    }
    if (seen.has(id)) problems.push('the same state already has an approval');
    seen.add(id);
    if (approval.title.trim() === '') problems.push('it has no title for the task');
    if (!isValidAccessPermissionId(approval.permission)) {
      problems.push(`"${approval.permission}" is not a permission ("resource.action") — it is who decides`);
    }
    if (approval.dueInDays !== undefined
      && !(Number.isInteger(approval.dueInDays) && approval.dueInDays >= 1 && approval.dueInDays <= MAX_APPROVAL_DAYS)) {
      problems.push(`dueInDays ${approval.dueInDays} is not a whole number of days from 1 to ${MAX_APPROVAL_DAYS}`);
    }
    if (decisions.length === 0) problems.push('no transition with a decision trigger leaves the state, so nothing happens after it');
    if (problems.length > 0) {
      issues.push(make('behavior.approval.invalid', 'error', {
        entity: approval.entity,
        field: approval.state,
        message: `The approval of "${approval.entity}" in "${approval.state}" ${problems.join('; ')}.`,
        suggestion: '{ entity, state, title: "Approve the discount", permission: "sales.approve", dueInDays: 2 } — and one '
          + 'transition out of that state per outcome, triggered by { kind: "decision", outcome: "approved" | "rejected" | '
          + '"expired" }.',
        howToDeclareException: 'None.',
      }));
    } else if (approval.dueInDays !== undefined
      && !decisions.some((one) => one.trigger.kind === 'decision' && one.trigger.outcome === APPROVAL_EXPIRED_OUTCOME)) {
      issues.push(make('behavior.approval.expiry-unhandled', 'warning', {
        entity: approval.entity,
        field: approval.state,
        message: `The approval of "${approval.state}" expires after ${approval.dueInDays} day(s), and no transition follows `
          + `"${APPROVAL_EXPIRED_OUTCOME}": the task closes and the record stays in "${approval.state}" with nobody asked again.`,
        suggestion: `A transition out of "${approval.state}" with { kind: "decision", outcome: "${APPROVAL_EXPIRED_OUTCOME}" } — or `
          + 'drop dueInDays if the decision may take as long as it takes.',
        howToDeclareException: 'None needed when staying put is the intent; this is the warning that nothing moves it.',
      }));
    }
    if (problems.length === 0 && !knownPermissions.has(approval.permission)) {
      issues.push(make('behavior.transition.permission-undeclared', 'info', {
        entity: approval.entity,
        field: approval.state,
        message: `"${approval.permission}" decides the approval of "${approval.state}", and it is neither derived from a `
          + 'collection nor one the kernel declares, so nothing offers it to the office when it builds a profile.',
        suggestion: 'Declare it in the package: contributes: [accessPermissionContribution({ id, name, description })].',
        howToDeclareException: 'Nothing to declare — this is information. It is a defect only if the package ships without it.',
      }));
    }
  }

  const outcomes = new Map<string, string>();
  for (const transition of behavior.transitions) {
    const trigger = transition.trigger;
    if (trigger.kind === 'timeout' && timeoutDays(trigger.after) === null) {
      issues.push(make('behavior.transition.timeout-invalid', 'error', {
        entity: transition.entity,
        field: transition.name,
        message: `"${transition.name}" happens after "${trigger.after}" in ${originsText(transition)}, which is not a whole number `
          + `of days from 1 to ${MAX_WAIT_DAYS} — the wait counts days.`,
        suggestion: '{ kind: "timeout", after: "15d" } — fifteen days after the record entered the state, if it is still there.',
        howToDeclareException: 'None.',
      }));
    }
    // A decisão com várias origens já foi recusada em `originIssues`: ela é de uma aprovação só.
    if (trigger.kind !== 'decision' || originsOf(transition).length > 1) continue;
    const [origin] = originsOf(transition);
    const approval = (behavior.approvals ?? []).find((one) => one.entity === transition.entity && one.state === origin);
    const problems: string[] = [];
    if (approval === undefined) problems.push(`"${origin}" has no approval to decide`);
    if (!(APPROVAL_OUTCOMES as readonly string[]).includes(trigger.outcome)) {
      problems.push(`"${trigger.outcome}" is not an outcome (${APPROVAL_OUTCOMES.join(', ')})`);
    } else if (trigger.outcome === APPROVAL_EXPIRED_OUTCOME && approval !== undefined && approval.dueInDays === undefined) {
      problems.push('it follows "expired", and the approval has no dueInDays to expire');
    }
    const key = `${transition.entity}\u0000${origin}\u0000${trigger.outcome}`;
    const before = outcomes.get(key);
    if (before !== undefined) problems.push(`"${before}" already follows "${trigger.outcome}"`);
    outcomes.set(key, transition.name);
    if (problems.length === 0) continue;
    issues.push(make('behavior.transition.decision-invalid', 'error', {
      entity: transition.entity,
      field: transition.name,
      message: `"${transition.name}" follows a decision, and ${problems.join('; ')}.`,
      suggestion: `Declare the approval of "${origin}" in approvals, and one transition out of it per outcome: `
        + `${APPROVAL_OUTCOMES.map((one) => `"${one}"`).join(', ')} (expired only with dueInDays).`,
      howToDeclareException: 'None. The outcomes are the kernel\'s own, already translated for every office.',
    }));
  }
  return issues;
};

/**
 * A CHAVE DE AÇÃO é da tela: duas transições com a mesma chave viravam duas ações com a mesma `key`, e a
 * instalação ficava com uma delas. A única forma legítima de dividir uma chave é o INTERRUPTOR — o par
 * inverso de uma entidade (A → B e B → A), em que uma das duas diz que é a que liga. Ele vira uma ação
 * com `activeWhen` e um fluxo que ramifica pelo estado; por isso ele não pergunta nada: um formulário ou
 * uma confirmação seriam de uma das passagens só.
 */
const sharedActionIssues = (behavior: BehaviorModel): DomainIssue[] => {
  const byAction = new Map<string, BehaviorTransition[]>();
  for (const transition of behavior.transitions) {
    if (transition.trigger.kind !== 'user-action') continue;
    byAction.set(transition.trigger.action, [...(byAction.get(transition.trigger.action) ?? []), transition]);
  }
  const issues: DomainIssue[] = [];
  for (const [action, group] of byAction) {
    const turning = group.filter((one) => one.trigger.kind === 'user-action' && one.trigger.turnsOn === true);
    const problems: string[] = [];
    if (group.length === 1) {
      if (turning.length > 0) problems.push('it says turnsOn, and no other transition shares the action, so there is no switch');
    } else {
      const [first, second] = group;
      if (group.length > 2) problems.push(`${group.length} transitions share it (${group.map((one) => `"${one.name}"`).join(', ')}), and a switch has two`);
      else if (first.entity !== second.entity) problems.push('they belong to two entities');
      else if (isSelfLoop(first) || isSelfLoop(second)) problems.push('one of them does not move the state');
      else if (originsOf(first).length > 1 || originsOf(second).length > 1) {
        problems.push('a switch flips between two states, and one of them leaves from several — that is one passage with a list in `from`, on its own key');
      } else if (originsOf(first)[0] !== second.to || first.to !== originsOf(second)[0]) {
        problems.push(`"${first.name}" (${originsOf(first)[0]} -> ${first.to}) and "${second.name}" (${originsOf(second)[0]} -> ${second.to}) are not inverse`);
      }
      if (turning.length !== 1) problems.push(`${turning.length === 0 ? 'neither' : 'both'} says turnsOn — exactly one turns the switch on`);
      if ((first.permission ?? '') !== (second?.permission ?? '')) problems.push('they ask different permissions of one button');
      if (group.some((one) => one.confirm !== undefined || (one.asks ?? []).length > 0)) problems.push('a switch flips; it does not confirm or ask');
    }
    if (problems.length === 0) continue;
    issues.push(make('behavior.transition.action-shared', 'error', {
      entity: group[0].entity,
      field: group[0].name,
      message: `The action "${action}" ${problems.join('; ')}.`,
      suggestion: 'One gesture valid from several states is ONE transition with a list: from: ["todo", "doing"]. Otherwise '
        + 'give each passage its own action key — or, for a pair of states a person flips back and forth, two inverse '
        + 'transitions on one key, the one that turns it on with { kind: "user-action", action, turnsOn: true }.',
      howToDeclareException: 'None. One key is one button on the screen.',
    }));
  }
  return issues;
};

/** O fluxo de cada aprovação válida — os ramos são as transições de decisão que saem do estado. */
const approvalWorkflows = (
  behavior: BehaviorModel,
  handles: ReadonlyMap<string, BehaviorEntityHandle>,
): ApprovalWorkflow[] => (behavior.approvals ?? []).flatMap((approval) => {
  const handle = handles.get(approval.entity);
  const state = behavior.states.find((one) => one.entity === approval.entity);
  if (handle === undefined || state === undefined) return [];
  const decisions = behavior.transitions.filter((one) =>
    one.entity === approval.entity && originsOf(one).includes(approval.state) && one.trigger.kind === 'decision');
  return decisions.length === 0 ? [] : [approvalWorkflowOf(approval, decisions, state.field, handle.collection)];
});

export const validateBehaviorModel = (
  model: DomainModel,
  behavior: BehaviorModel,
  catalog: DomainCatalog,
): BehaviorValidation => {
  const handles = buildHandles(model, catalog);
  const vocabulary = recordVocabulary(model, catalog);
  const knownPermissions = knownPermissionSet(model, catalog);

  const { issues: transitionProblems, transitions } = transitionIssues(
    behavior,
    model.relationships,
    handles,
    vocabulary,
    knownPermissions,
  );

  return {
    issues: [
      ...stateIssues(behavior, handles),
      ...reachabilityIssues(behavior),
      ...transitionProblems,
      ...approvalIssues(behavior, knownPermissions),
      ...sharedActionIssues(behavior),
      ...invariantIssues(behavior, handles, vocabulary),
    ],
    transitions,
    approvals: approvalWorkflows(behavior, handles),
  };
};
