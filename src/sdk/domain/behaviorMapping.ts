import { ENTITY_EVENT_ACTIONS, WORKFLOW_CALLED_EVENT, WORKFLOW_EVENT_CATALOG } from '../../domain/schema/eventCatalog';
import { DATE_REACHED_ACTION, WORKFLOW_SCHEDULE_EVENT } from '../../domain/schema/workflowClock';
import type { WorkflowDateReached, WorkflowSchedule } from '../../domain/schema/workflowClock';
import { CONTROL_STEP_TYPES, CORE_STEP_CATALOG } from '../../domain/schema/workflowStepCatalog';
import { ACTION_RECORD_PARAMETER, ACTION_RETURN_KEYS } from '../../domain/entities/Action';
import type { BehaviorApproval, BehaviorEffect, BehaviorTransition, EffectKind } from './behaviorModel';
import { WORKFLOW_APPROVAL_SINCE_KERNEL } from '../../domain/schema/workflowTask';
import { MAX_WAIT_DAYS, WAIT_FOR_STEP_ID, WORKFLOW_WAIT_FOR_SINCE_KERNEL } from '../../domain/schema/workflowWait';
import { effectEntity, isFanOut, isSelfLoop, originsOf, writesThroughReference } from './behaviorModel';
import { allOf, anyOf } from '../../domain/schema/expressionSyntax';
import { DEFAULT_MAX_FK_DEPTH } from '../../domain/schema/pathResolver';
import { UPSERT_UPDATE_ONLY_SINCE_KERNEL } from '../../domain/schema/mutationSpec';
import { PAGED_LOOP_DEFAULT_PAGE_SIZE, WORKFLOW_PAGED_LOOP_SINCE_KERNEL } from '../../domain/schema/workflowLoopQuery';
import { extractFieldExpressionDependencies } from '../../domain/schema/fieldExpression';
import { PORTAL_AUTOMATION_INVITES_SINCE_KERNEL } from '../../domain/schema/portal';
import { PORTAL_ROLES_SINCE_KERNEL } from '../../domain/schema/portalRole';

/**
 * A TRADUÇÃO — comportamento para mecanismo que existe mesmo, e RECUSA alta para o que não existe.
 *
 * É a tabela irmã de `STORAGE_MECHANISMS`, e existe pelo mesmo motivo: um modelo pode descrever
 * qualquer coisa, e a plataforma tem um número finito de mecanismos. Um plano que aceitasse
 * `trigger: schedule` e depois não gerasse relógio nenhum seria pior que a ausência do campo — o
 * autor entregaria "cobrança vence todo dia 5" e ninguém nunca seria cobrado, sem erro em lugar
 * nenhum.
 *
 * O que cada linha é obrigada a fazer:
 *
 * - **Nomear um mecanismo REAL, pelo identificador dele.** `stepIds` são conferidos contra
 *   `CORE_STEP_DEFINITION_IDS` e `CONTROL_STEP_TYPES` no teste, e é o que impede a tabela de
 *   prometer um passo que ninguém registrou (`Delay` é o precedente: está na união de tipos, nunca
 *   foi implementado, e o guia prometia "espera antes dos passos seguintes").
 * - **Dizer `supported: false` quando não há mecanismo**, com o motivo no lugar da promessa.
 *
 * E o que ela NÃO é: um construtor. Ela diz o que precisa existir; quem escreve o `plugin.ts` é o
 * autor, exatamente como `generate_artifact_plan` devolve plano e nunca arquivo.
 */

/**
 * Existe gatilho de RELÓGIO nesta instalação?
 *
 * Derivado, e não escrito à mão: todo gatilho de workflow é uma entrada de
 * `WORKFLOW_EVENT_CATALOG`, e nenhuma delas é temporal. No dia em que o kernel publicar um
 * `schedule.*`, esta constante vira `true` sozinha e a recusa desaparece com ela — que é o oposto
 * de uma frase de documentação dizendo "não há agendamento", verdadeira até alguém acrescentar um.
 */
const SCHEDULE_EVENT_PATTERN = /^(schedule|cron|timer)\b/;

export const SCHEDULE_EVENTS: string[] = WORKFLOW_EVENT_CATALOG
  .map((entry) => entry.name)
  .filter((name) => SCHEDULE_EVENT_PATTERN.test(name));

export const SCHEDULE_TRIGGER_SUPPORTED = SCHEDULE_EVENTS.length > 0;

/**
 * Os eventos cujos fluxos são CANDIDATOS de uma superfície que os escolhe sozinha, e que por isso
 * exigem descrição.
 *
 * Derivado, e é o que impede a lista de mentir: o passo `ai-detect-workflow` monta os candidatos com
 * `findEnabledByEvent(tenantId, WORKFLOW_CALLED_EVENT)` e então descarta todo fluxo cuja
 * `description` esteja vazia — o filtro está no passo, e outra vez em `detectWorkflowIds`. Um fluxo
 * chamável sem descrição instala, roda quando alguém aperta o botão, e é invisível para a única
 * superfície que o escolheria por conta própria: nenhuma tela mostra a ausência, e nenhum teste
 * reprova. Este é o único evento assim hoje.
 */
export const DESCRIPTION_REQUIRED_EVENTS: string[] = [WORKFLOW_CALLED_EVENT];

/**
 * O mecanismo que exige a descrição, nomeado uma vez — o plano, o detector e o guia citam a MESMA
 * frase, em vez de três redações do mesmo motivo.
 */
export const DESCRIPTION_REQUIRED_BECAUSE =
  'the "ai-detect-workflow" step lists callable flows and drops every one whose description is empty, '
  + 'so a flow with none is invisible to the only surface that picks a flow on its own';

export const BEHAVIOR_CONCERNS = ['trigger', 'guard', 'effect', 'invariant', 'permission'] as const;
export type BehaviorConcern = (typeof BEHAVIOR_CONCERNS)[number];

export interface BehaviorMechanism {
  concern: BehaviorConcern;
  /** O que o modelo declara — o valor, tal como ele é escrito. */
  declares: string;
  /** O mecanismo da plataforma que o consome, em uma linha. */
  mechanism: string;
  /** A declaração concreta, do jeito que o autor a escreve no pacote. */
  declaredAs: string;
  /** Os passos citados, por `stepDefinitionId` (ou nó de controle). Vazio quando não há passo. */
  stepIds: string[];
  /** `false` = não existe mecanismo; a recusa vai com o motivo. */
  supported: boolean;
}

/**
 * Uma linha por mecanismo, e são estas. Fonte também do recurso `microteia://domain-model/rules` e da tabela do
 * `AGENTS.md` — a documentação lê daqui, e não de uma cópia em prosa que envelhece sozinha.
 */
export const BEHAVIOR_MECHANISMS: BehaviorMechanism[] = [
  {
    concern: 'trigger',
    declares: 'entity-event',
    mechanism: `a workflow listening to the collection's own event (\`<eventPrefix ?? collection>.${ENTITY_EVENT_ACTIONS[0]}\`)`,
    declaredAs: "workflows: [{ eventName: '<collection>.saved', condition, steps }]",
    stepIds: [],
    supported: true,
  },
  {
    concern: 'trigger',
    declares: 'user-action',
    mechanism: `a callable workflow (\`${WORKFLOW_CALLED_EVENT}\`) plus the record action that invokes it`,
    declaredAs:
      `workflows: [{ eventName: '${WORKFLOW_CALLED_EVENT}', parameters: [{ key: '${ACTION_RECORD_PARAMETER}', `
      + "type: 'EntityReference', entityType: <collection> }], steps: [..., <the answer map>] }] "
      + 'PLUS actions: [{ key, workflowId: <that templateId> }], and the action is listed in the target '
      + "screen's cardActionIds / viewActionIds. The button sends its record as "
      + `\`${ACTION_RECORD_PARAMETER}\` on every run, and reads ${ACTION_RETURN_KEYS.join(' / ')} from the last step`,
    stepIds: ['map'],
    supported: true,
  },
  {
    concern: 'trigger',
    declares: 'schedule',
    mechanism: SCHEDULE_TRIGGER_SUPPORTED
      ? `the kernel clock (\`${SCHEDULE_EVENTS.join(', ')}\`): it wakes the workflow at the cron time, in the office time `
        + 'zone, with no record and no actor — the workflow queries the records in the `from` state and loops over them'
      : 'NONE. No event in this installation is time-based, and the `Delay` step type was never registered either',
    declaredAs: SCHEDULE_TRIGGER_SUPPORTED
      ? `workflows: [{ eventName: '${WORKFLOW_SCHEDULE_EVENT}', schedule: { cron: <when> }, steps: [query, Loop] }]`
      : 'nothing declares it. Move the decision to the moment something is WRITTEN or a person acts',
    stepIds: SCHEDULE_TRIGGER_SUPPORTED ? ['query', 'Loop'] : [],
    supported: SCHEDULE_TRIGGER_SUPPORTED,
  },
  {
    concern: 'trigger',
    declares: 'date-reached',
    mechanism: `the kernel clock, by record (\`<eventPrefix ?? collection>.${DATE_REACHED_ACTION}\`): once per record and per `
      + 'date value, at `at` in the office time zone, the record as the payload — a changed date fires again',
    declaredAs: `workflows: [{ eventName: '<collection>.${DATE_REACHED_ACTION}', dateReached: { field, offset, at }, condition, steps }]`,
    stepIds: [],
    supported: true,
  },
  {
    concern: 'trigger',
    declares: 'decision',
    mechanism: 'the outcome of the approval declared on the `from` state: when the record ENTERS that state, one workflow '
      + 'asks whoever holds the permission — the approval step stops the run, the task lands in their list, and the '
      + 'outcome resumes it — and each decision transition is the branch of one outcome (approved, rejected, or expired '
      + 'after dueInDays). It pauses, so it lives in its own save-triggered workflow, never in a button\'s flow',
    declaredAs: "workflows: [{ eventName: '<collection>.saved', condition: <entering the state>, steps: [{ stepDefinitionId: "
      + "'approval', configuration: { title, message?, assigneePermission, dueInDays? } }, then a Condition per outcome on "
      + `output.<step>.outcome, each branch the transition's steps }] — requires kernel ^${WORKFLOW_APPROVAL_SINCE_KERNEL}`,
    stepIds: ['approval', CONTROL_STEP_TYPES[0]],
    supported: true,
  },
  {
    concern: 'trigger',
    declares: 'timeout',
    mechanism: 'the record staying in `from` for `after` days: when it ENTERS the state, a workflow waits for its next save '
      + 'that takes it out (wait-for), at most `after` days; only when the wait times out does the passage happen. '
      + 'No scan of every record, and no date field to declare',
    declaredAs: "workflows: [{ eventName: '<collection>.saved', condition: <entering the state>, steps: [{ stepDefinitionId: "
      + "'wait-for', configuration: { eventName: '<collection>.saved', recordId: event.id, until: 'event.<state> != \"<from>\"', "
      + "timeoutInDays } }, then a Condition on output.<step>.timedOut with the transition's steps }] — requires kernel "
      + `^${WORKFLOW_WAIT_FOR_SINCE_KERNEL}`,
    stepIds: [WAIT_FOR_STEP_ID, CONTROL_STEP_TYPES[0]],
    supported: true,
  },
  {
    concern: 'guard',
    declares: 'guard.expression',
    mechanism: 'the condition node, or the workflow-level condition evaluated BEFORE any step',
    declaredAs:
      "a step { type: 'Condition', condition, branches: { whenTrue, whenFalse } }, or the definition's "
      + "own `condition` when the whole flow depends on it. NEVER a 'script' step: a script is code to "
      + 'review, and a condition is a declaration to read',
    stepIds: [CONTROL_STEP_TYPES[0]],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'set-field / create-record / update-record',
    mechanism: 'the data step that writes ONE record, by id: the record of the transition, or a new one with '
      + 'create-record. Another entity\'s existing records need `via` or `through`, below — without them the model '
      + 'cannot say which',
    declaredAs: "a step { stepDefinitionId: 'upsert' } with an UpsertStepConfig",
    stepIds: ['upsert'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'update-record with via',
    mechanism: 'a FOLLOW-UP workflow on the save of the record of the transition, when the state makes exactly this '
      + 'passage: a top-level paged Loop over the records whose `via` points at it (narrowed by `where`), a page per '
      + 'clock tick and no ceiling, writing each with a map and an upsert. Not inside the transition\'s own flow: only a '
      + 'run started by an event, a clock or a date may pause between pages, and a button\'s flow never is one',
    declaredAs: "workflows: [{ eventName: '<collection>.saved', condition: 'event.<state> == \"<to>\" and "
      + "event.old.<state> == \"<from>\"', steps: [{ type: 'Loop', loop: { query: { spec: { table, where: [{ path: "
      + "<via>, op: 'eq', value: { kind: 'Event', path: 'id' } }, ...where], limit, projections: [] }, pageSize }, "
      + `body: [map { id, <field>: <value> }, upsert] } }] }] — and the package requires kernel ^${WORKFLOW_PAGED_LOOP_SINCE_KERNEL}`,
    stepIds: ['Loop', 'map', 'upsert'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'update-record with through',
    mechanism: 'steps of the transition\'s OWN flow, before the state is written: a condition that the reference is not '
      + 'empty, then a map whose id is the reference read from the record of the transition and an upsert that only '
      + 'updates. The record pointed at is always one and its id is already in hand — no query, no ceiling, no pause, so '
      + 'a button\'s flow carries it too',
    declaredAs: "{ type: 'Condition', condition: 'not isEmpty(<record>.<through>)', branches: { whenTrue: [map { id: "
      + "{ kind: 'Expression', expression: '<record>.<through>' }, <field>: <value> }, upsert { table, source: 'input', "
      + "property: <the map>, updateOnly: true }] } } — <record> is event.recordId on a button and event on a save, a date, "
      + `a decision or a timeout; and the package requires kernel ^${UPSERT_UPDATE_ONLY_SINCE_KERNEL}`,
    stepIds: [CONTROL_STEP_TYPES[0], 'map', 'upsert'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'delete-record',
    mechanism: 'the data step that removes ONE record, by id: the record of the transition. Another entity\'s '
      + 'records only go with `via`, below — a wrong delete cannot be undone',
    declaredAs: "a step { stepDefinitionId: 'remove' } with a RemoveStepConfig",
    stepIds: ['remove'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'delete-record with via',
    mechanism: 'the same FOLLOW-UP workflow as the update with `via`, removing each record instead of writing it — and only '
      + 'for a child the record OWNS (a composition relationship). On a passage it follows the save into `to`; on a '
      + 'delete trigger it follows the delete, which is the cascade. A person\'s gesture must ask first (`confirm`)',
    declaredAs: "workflows: [{ eventName: '<collection>.saved' (or '<collection>.deleted', condition 'event.<state> == "
      + "\"<from>\"'), steps: [{ type: 'Loop', loop: { query: { spec: { table, where: [{ path: <via>, op: 'eq', value: "
      + "{ kind: 'Event', path: 'id' } }, ...where], limit, projections: [] }, pageSize }, body: [remove { table, id: "
      + `<the item's id> }] } }] }] — and the package requires kernel ^${WORKFLOW_PAGED_LOOP_SINCE_KERNEL}`,
    stepIds: ['Loop', 'remove'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'total',
    mechanism: 'NO STEP. The field declares the aggregate and the kernel recomputes it on every child write',
    declaredAs:
      "field { aggregation: { from, via, op, field } } on the parent — never logic.compute, which sees no "
      + 'child at all and returns zero forever',
    stepIds: [],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'notify',
    mechanism: 'the notification step, with the title and the body the recipient reads',
    declaredAs: "a step { stepDefinitionId: 'notify', configuration: { title, message } } — in an extension both are "
      + 'message references, translated for each recipient',
    stepIds: ['notify'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'call-automation',
    mechanism: 'the step that calls another workflow',
    declaredAs: "a step { stepDefinitionId: 'call-workflow', configuration: { targetWorkflowId } }",
    stepIds: ['call-workflow'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'wait',
    mechanism: 'the wait step: the run pauses there and continues later, in the same run, with the effects after it. '
      + 'Only on a save or a date trigger — a button cannot wait, and a schedule runs its effects inside a loop. The '
      + 'effects after it see the record as it was at the passage: the wait does not re-check the state',
    declaredAs: "a top-level step { stepDefinitionId: 'delay', configuration: { duration } }, in the position of the "
      + 'effect; a guard moves into the workflow condition so the wait stays at the top level',
    stepIds: ['delay'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'generate-document',
    mechanism: 'the step that fills a document template with the record of the transition and attaches the PDF or '
      + 'Word file to its Documents tab. The template names the screen, so the record is always the one of the '
      + 'entity of the transition — never on a delete, when there is no record left to attach to',
    declaredAs: "a step { stepDefinitionId: 'render-document', configuration: { templateKey, recordId, output? } }, "
      + 'with the template declared through documentTemplateContribution on the same screen',
    stepIds: ['render-document'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'portal-invite',
    mechanism: 'the step that gives the guest whose address is in `field` access to the record of the transition in the '
      + 'portal, with `role` when given — never on a delete, when there is no record to invite to. It only runs when the '
      + 'screen of the entity is a portal subject that lets automations invite: which screen goes to the portal, what '
      + 'the guest sees and whether automations may invite are the organization\'s exposure decisions, handed back by '
      + `the plan, never written by it. Requires kernel ^${PORTAL_AUTOMATION_INVITES_SINCE_KERNEL} (^${PORTAL_ROLES_SINCE_KERNEL} `
      + 'with a role)',
    declaredAs: "a step { stepDefinitionId: 'portal-invite', configuration: { subjectCollection: <collection>, "
      + 'subjectRecordId: <the record\'s id>, email: <the record\'s field>, role? } }, and on the screen — by the '
      + "organization — portal: { subject: 'self', fields, invites: { automation: true } }",
    stepIds: ['portal-invite'],
    supported: true,
  },
  {
    concern: 'effect',
    declares: 'portal-revoke',
    mechanism: 'the step that takes the guest whose address is in `field` off the record of the transition. Taking access '
      + 'away exposes nothing, so it needs no door, and it also runs on the delete of the record',
    declaredAs: "a step { stepDefinitionId: 'portal-revoke', configuration: { subjectCollection: <collection>, "
      + `subjectRecordId: <the record's id>, email: <the record's field> } } — requires kernel ^${PORTAL_AUTOMATION_INVITES_SINCE_KERNEL}`,
    stepIds: ['portal-revoke'],
    supported: true,
  },
  {
    concern: 'invariant',
    declares: "scope 'field'",
    mechanism: "the field's own rule — evaluated as the person types AND on the write path, which throws",
    declaredAs: "field { logic: { validate: 'if(<expression>, null, \"<message>\")' } } — the expression RETURNS the "
      + 'error message, and null (or an empty text, or false) accepts the value. This is the only invariant the platform '
      + 'enforces before the document exists, and it is why a blocking rule is written as a field rule',
    stepIds: [],
    supported: true,
  },
  {
    concern: 'invariant',
    declares: "scope 'record'",
    mechanism: 'the step that validates a whole object against the entity schema — INSIDE a flow, so after the write '
      + 'that started it',
    declaredAs: "a step { stepDefinitionId: 'validate-object' } with a ValidateStepConfig, plus an 'exit' on the branch "
      + 'that refuses. It reports the record that is already wrong; it does not undo the write. The write path itself '
      + 'carries FIELD rules only',
    stepIds: ['validate-object', 'exit'],
    supported: true,
  },
  {
    concern: 'invariant',
    declares: "scope 'transition', enforcement 'blocks'",
    mechanism: "the write path: the field's own rule, and the record action that refuses the gesture",
    declaredAs: "field { logic: { validate: 'if(<expression>, null, \"<message>\")' } } — which the repository THROWS "
      + "on, before the document is written — plus, on a user-action transition, the action's disabledWhen / hiddenWhen over "
      + "`record.<field>` and the flow's own condition, which is evaluated before the flow's upsert",
    stepIds: [],
    supported: true,
  },
  {
    concern: 'invariant',
    declares: "scope 'transition', enforcement 'reacts'",
    mechanism: 'the workflow condition plus the step that stops the flow. The record is ALREADY written',
    declaredAs: "the definition's `condition`, plus a step { stepDefinitionId: 'exit' } on the branch that refuses. On "
      + '`<collection>.saved` the document was committed before the event existed — the publisher is an '
      + 'onDocumentWritten trigger — and nothing rolls it back: what this stops is the rest of the flow',
    stepIds: ['exit'],
    supported: true,
  },
  {
    concern: 'invariant',
    declares: "scope 'collection'",
    mechanism: 'a declared KEY on the entity. The value is reserved in a document whose id derives from the value '
      + 'itself, written in the same batch as the record — and creating that document is the lock, so two writes at '
      + 'the same instant do not both pass',
    declaredAs: "screen { keys: [{ name, kind: 'unique' | 'primary', fields, scope, normalize, sparse }] }, or "
      + '`unique: true` on the field when one field is the whole key. NEVER an expression: a validate sees ONE record '
      + 'and cannot query the others, and a workflow on `<collection>.saved` finds the duplicate after it exists',
    stepIds: [],
    supported: true,
  },
  {
    concern: 'permission',
    declares: 'transition.permission',
    mechanism: 'a declared capability, asked inside the declaration itself',
    declaredAs:
      "contributes: [accessPermissionContribution({ id: 'resource.action', name })], asked with "
      + 'hasPermission("resource.action") in the action\'s hiddenWhen / disabledWhen and in the step condition. '
      + 'Every collection already yields <collection>.read|create|update|delete for free',
    stepIds: [],
    supported: true,
  },
];

export const mechanismsFor = (concern: BehaviorConcern): BehaviorMechanism[] =>
  BEHAVIOR_MECHANISMS.filter((one) => one.concern === concern);

/** O passo de cada tipo de efeito, na mesma tabela que a documentação lê. */
const EFFECT_STEPS: Record<EffectKind, string[]> = {
  'set-field': ['upsert'],
  'create-record': ['upsert'],
  'update-record': ['upsert'],
  'delete-record': ['remove'],
  total: [],
  notify: ['notify'],
  'call-automation': ['call-workflow'],
  wait: ['delay'],
  'generate-document': ['render-document'],
  'portal-invite': ['portal-invite'],
  'portal-revoke': ['portal-revoke'],
};

/**
 * Os arquivos que o efeito `generate-document` aceita — lidos das opções do input `output` do passo,
 * e não escritos aqui: um formato novo no passo chega ao modelo sem uma segunda lista para esquecer.
 */
export const DOCUMENT_EFFECT_OUTPUTS: readonly string[] = (() => {
  const options = CORE_STEP_CATALOG
    .find((step) => step.id === 'render-document')?.inputs
    .find((input) => input.id === 'output')?.options;
  return options?.kind === 'Static' ? options.options.map((option) => option.value) : [];
})();

export const stepsOfEffect = (effect: BehaviorEffect): string[] => EFFECT_STEPS[effect.kind];

/**
 * Onde o `from` é comparado DE VERDADE, e com que vocabulário.
 *
 * Existe porque a comparação não mora no mesmo lugar nos três gatilhos, e um `from` que não é
 * verificável em runtime é decoração: o plano prometeria "de rascunho para confirmado" e o fluxo
 * rodaria em qualquer estado.
 *
 * No gatilho de gravação os três valores estão no payload, publicados por
 * `publishWorkflowEventOnEntityChange`: o ATUAL na raiz, o ANTERIOR em `old` (ausente na inclusão) e
 * a distinção inclusão/alteração em `changeType`. Em `workflow.called` não há nenhum dos três — o
 * contexto é o dos PARÂMETROS declarados, e a entrada do catálogo tem `fields: []` e `hasOld: false`.
 * O campo do estado só chega ali por um parâmetro de referência, e é o hidratador que o resolve:
 * `buildHydrationPlan` materializa o salto e carrega o campo citado pela condição.
 */
export interface TransitionFromCheck {
  /** Onde mora a comparação que realmente impede a passagem. */
  where: 'workflow-condition' | 'action-visibility' | 'query-filter';
  /** A expressão, no vocabulário do escopo em que ela é avaliada. */
  expression: string;
  /** O parâmetro de referência sem o qual a condição do fluxo não resolve o campo do estado. */
  requiresParameter?: string;
  /** O caminho do valor ANTERIOR do campo — só o gatilho de gravação o traz. */
  previousValue?: string;
  /** A comparação que distingue inclusão de alteração — só o gatilho de gravação a traz. */
  creationTest?: string;
}

/** A espera do gatilho `timeout`, pronta para o passo `wait-for`. */
export interface TimeoutWait {
  /** O id do passo `wait-for` — é por ele que a condição do ramo lê `timedOut`. */
  stepName: string;
  eventName: string;
  recordId: string;
  until: string;
  timeoutInDays: number;
  /** A saída que diz que o prazo venceu — o ramo em que a passagem acontece. */
  passesWhen: string;
  requiresKernel: string;
}

/**
 * O fluxo de UMA aprovação: entra no estado, pede a decisão e segue pelo ramo do desfecho. As transições
 * de gatilho `decision` são os ramos — nenhuma delas é um fluxo próprio.
 */
export interface ApprovalWorkflow {
  entity: string;
  state: string;
  eventName: string;
  workflowCondition: string;
  /** O id do passo `approval` — é por ele que os ramos leem o desfecho. */
  stepName: string;
  approval: { title: string; message?: string; assigneePermission: string; dueInDays?: number };
  /** Um ramo por transição de decisão, comparando `output.approval.outcome`. */
  branches: { outcome: string; transition: string; condition: string; steps: string[] }[];
  requiresKernel: string;
}

/** O id do passo de aprovação que o plano propõe — é por ele que os ramos leem o desfecho. */
export const APPROVAL_STEP_NAME = 'approval';
const TIMEOUT_STEP_NAME = 'timeout';

/**
 * O registro ENTROU no estado: chegou nele agora, ou nasceu nele. Gravar de novo sem mudar o estado não
 * casa — senão cada gravação abriria outra aprovação ou outra espera.
 */
export const enteringState = (stateField: string, state: string): string =>
  `${WORKFLOW_EVENT_ROOT}.${stateField} == "${state}" and (${WORKFLOW_EVENT_ROOT}.changeType == "created" or `
  + `${WORKFLOW_EVENT_ROOT}.old.${stateField} != "${state}")`;

/**
 * O valor está em UMA das origens. Uma origem só sai como sempre saiu (`a == "x"`); várias saem entre
 * parênteses, porque a expressão é somada a outras com `and` e o `or` solto mudaria o que ela diz.
 */
export const stateIs = (ref: string, origins: readonly string[]): string =>
  (origins.length === 1 ? `${ref} == "${origins[0]}"` : `(${anyOf(origins.map((one) => `${ref} == "${one}"`))})`);

/** O valor não está em nenhuma das origens. */
const stateIsNot = (ref: string, origins: readonly string[]): string =>
  allOf(origins.map((one) => `${ref} != "${one}"`));

/**
 * ENTROU no conjunto das origens. Passar de uma origem a outra não é entrar: a espera que começou na
 * primeira continua contando — "aberto há 15 dias" é o que a lista diz.
 */
const enteringOrigins = (stateField: string, origins: readonly string[]): string =>
  (origins.length === 1
    ? enteringState(stateField, origins[0])
    : `${stateIs(`${WORKFLOW_EVENT_ROOT}.${stateField}`, origins)} and (${WORKFLOW_EVENT_ROOT}.changeType == "created" or `
      + `(${stateIsNot(`${WORKFLOW_EVENT_ROOT}.old.${stateField}`, origins)}))`);

/** Os passos de UMA passagem já decidida: a gravação do estado e os efeitos, sem a guarda. */
const passageSteps = (transition: BehaviorTransition): string[] => [
  ...referenceWriteSteps(transition),
  ...(isSelfLoop(transition) ? [] : ['upsert']),
  ...transition.effects.filter((effect) => !isFanOut(effect) && !writesThroughReference(effect)).flatMap(stepsOfEffect),
];

export const approvalWorkflowOf = (
  approval: BehaviorApproval,
  decisions: readonly BehaviorTransition[],
  stateField: string,
  collection: string,
): ApprovalWorkflow => ({
  entity: approval.entity,
  state: approval.state,
  eventName: `${collection}.${ENTITY_EVENT_ACTIONS[0]}`,
  workflowCondition: enteringState(stateField, approval.state),
  stepName: APPROVAL_STEP_NAME,
  approval: {
    title: approval.title,
    ...(approval.message === undefined ? {} : { message: approval.message }),
    assigneePermission: approval.permission,
    ...(approval.dueInDays === undefined ? {} : { dueInDays: approval.dueInDays }),
  },
  branches: decisions.map((transition) => {
    const outcome = transition.trigger.kind === 'decision' ? transition.trigger.outcome : '';
    const guard = transition.guard === undefined ? '' : ` and (${inWorkflowScope(transition.guard.expression)})`;
    return {
      outcome,
      transition: transition.name,
      condition: `output.${APPROVAL_STEP_NAME}.outcome == "${outcome}"${guard}`,
      steps: passageSteps(transition),
    };
  }),
  requiresKernel: WORKFLOW_APPROVAL_SINCE_KERNEL,
});

/** `15d` → 15; qualquer outra forma, `null`. */
export const timeoutDays = (after: string): number | null => {
  const match = /^(\d+)d$/.exec(after.trim());
  const days = match === null ? Number.NaN : Number(match[1]);
  return Number.isInteger(days) && days >= 1 && days <= MAX_WAIT_DAYS ? days : null;
};

export interface MappedTransition {
  transition: BehaviorTransition;
  /** O nome do evento que a dispara. */
  eventName: string;
  /** Quando o relógio a dispara — só no gatilho `schedule`. */
  schedule?: WorkflowSchedule;
  /** Qual data do registro a dispara — só no gatilho `date-reached`. */
  dateReached?: WorkflowDateReached;
  /**
   * O fluxo desta transição é candidato de uma superfície que escolhe sozinha, e portanto a
   * `description` dela não é opcional. Ver `DESCRIPTION_REQUIRED_EVENTS`.
   */
  describable: boolean;
  /** A chave da ação de registro que a invoca, quando o gatilho é de pessoa. */
  actionKey?: string;
  /**
   * O filtro avaliado ANTES de qualquer passo, em uma linha — EXPRESSÃO e nada mais.
   *
   * A nota que explica por que ela converge morava aqui dentro, entre parênteses, em prosa inglesa:
   * `status == "draft" (false after the write, which is what ends the cascade)`. Um campo com nome de
   * condição, emitido para quem escreve o `plugin.ts`, cujo valor não parseia — e o guia pede
   * justamente que o plano seja copiado verbatim. A explicação continua, em `conditionNote`.
   */
  workflowCondition: string;
  /** Por que a condição converge, quando há o que dizer. Prosa: nunca vai para dentro da expressão. */
  conditionNote?: string;
  /** Os passos, na ordem, por `stepDefinitionId` — ou o tipo do nó, quando é controle de fluxo. */
  steps: string[];
  permission?: string;
  /** Como o `from` é conferido em runtime. Ausente quando o gatilho não tem mecanismo nenhum. */
  fromCheck?: TransitionFromCheck;
  /**
   * Só no gatilho de pessoa: como o fluxo declara o registro do botão. Ele chega SEMPRE em
   * `recordId` — com ou sem formulário —, e é declará-lo como referência que deixa a condição ler os
   * campos dele. Um parâmetro com outro nome só seria preenchido pelo formulário de `promptParameters`.
   */
  recordParameter?: ActionRecordParameter;
  /** Só no gatilho de pessoa: o passo que responde ao botão, em todos os caminhos. */
  returns?: ActionReturnPlan;
  /** `false` quando o gatilho não tem mecanismo; a transição não vira automação nenhuma. */
  supported: boolean;
  /** Os fluxos de acompanhamento dos efeitos com `via` — um por efeito, fora do fluxo da transição. */
  followUps?: FollowUpWorkflow[];
  /** As gravações dos efeitos com `through` — passos deste fluxo, antes da gravação do estado. */
  referenceWrites?: ReferenceWrite[];
  /** Só no gatilho `timeout`: a espera que precede a passagem. */
  timeoutWait?: TimeoutWait;
  /** Só no gatilho `decision`: o estado cuja aprovação esta transição é um ramo. */
  approvalOf?: string;
}

/**
 * O fluxo que alcança OS registros de uma relação. Ele escuta a gravação do registro da transição
 * quando o estado faz EXATAMENTE esta passagem — `old` no `from`, agora no `to` —, então outra transição
 * para o mesmo destino não o dispara, e gravar de novo no destino também não. Na transição disparada
 * pela EXCLUSÃO, escuta a exclusão: o payload é a imagem anterior, e o estado lido é o `from`.
 */
export interface FollowUpWorkflow {
  /** A posição do efeito na transição. */
  effect: number;
  /** A entidade alcançada. */
  entity: string;
  /** `update` grava em cada registro; `delete` remove cada um. */
  kind: 'update' | 'delete';
  eventName: string;
  workflowCondition: string;
  /** A consulta paginada: só igualdades, que descem ao banco e paginam pelo id, sem índice composto. */
  loop: {
    table: string;
    where: { path: string; op: 'eq'; value: string }[];
    pageSize: number;
  };
  /** Só em `update`: o que cada registro recebe. */
  set?: { field: string; value: string };
  steps: string[];
  body: string[];
  requiresKernel: string;
}

/** O fluxo de acompanhamento de um efeito com `via`. */
export const followUpOf = (
  transition: BehaviorTransition,
  effectIndex: number,
  stateField: string,
  collection: string,
  targetCollection: string,
): FollowUpWorkflow => {
  const effect = transition.effects[effectIndex];
  const origins = originsOf(transition);
  const removes = effect.kind === 'delete-record';
  const onDelete = transition.trigger.kind === 'entity-event' && transition.trigger.event === 'deleted';
  return {
    effect: effectIndex,
    entity: effectEntity(effect, transition),
    kind: removes ? 'delete' : 'update',
    eventName: `${collection}.${ENTITY_EVENT_ACTIONS[onDelete ? 1 : 0]}`,
    workflowCondition: onDelete
      ? stateIs(`${WORKFLOW_EVENT_ROOT}.${stateField}`, origins)
      : `${WORKFLOW_EVENT_ROOT}.${stateField} == "${transition.to}" and `
        + stateIs(`${WORKFLOW_EVENT_ROOT}.old.${stateField}`, origins),
    loop: {
      table: targetCollection,
      where: [
        { path: effect.via ?? '', op: 'eq', value: `${WORKFLOW_EVENT_ROOT}.id` },
        ...Object.entries(effect.where ?? {}).map(([path, value]) => ({ path, op: 'eq' as const, value: JSON.stringify(value) })),
      ],
      pageSize: PAGED_LOOP_DEFAULT_PAGE_SIZE,
    },
    ...(removes ? {} : { set: { field: effect.field ?? '', value: effect.value ?? '' } }),
    steps: [CONTROL_STEP_TYPES[1]],
    // O id de cada registro vem do item do laço; a página seguinte começa depois do último id, então
    // remover dentro da página não desloca nada.
    body: removes ? ['remove'] : ['map', 'upsert'],
    requiresKernel: WORKFLOW_PAGED_LOOP_SINCE_KERNEL,
  };
};

/**
 * Quantos trechos um `through` pode ter. A hidratação lê no máximo `DEFAULT_MAX_FK_DEPTH` referências por
 * caminho, e conta a ÚLTIMA também; no botão, o próprio `recordId` já é uma delas. Um caminho mais longo
 * não falha: o id sai vazio — e é exatamente a referência vazia que a gravação precisa pular.
 */
export const maxThroughHops = (trigger: BehaviorTransition['trigger']): number =>
  DEFAULT_MAX_FK_DEPTH - (trigger.kind === 'user-action' ? 1 : 0);

/** Onde o registro da transição está, no escopo do fluxo: no botão ele chega em `recordId`. */
export const recordRootOf = (trigger: BehaviorTransition['trigger']): string =>
  trigger.kind === 'user-action' ? `${WORKFLOW_EVENT_ROOT}.${ACTION_RECORD_PARAMETER}` : WORKFLOW_EVENT_ROOT;

/**
 * A gravação no registro APONTADO por uma referência da transição — um grupo por caminho, porque dois
 * campos gravados pelo mesmo caminho são o mesmo registro: um `map` e um `upsert`, não dois.
 *
 * Ela é passo do PRÓPRIO fluxo, e vem ANTES da gravação do estado: se ela falha (o registro congelou, uma
 * regra recusou, ele foi excluído), o registro da transição fica onde estava, e repetir o gesto regrava os
 * mesmos valores. Na ordem inversa, o pedido ficava "aprovado" com o cadastro intacto.
 */
export interface ReferenceWrite {
  /** As posições dos efeitos que o grupo reúne. */
  effects: number[];
  /** A entidade alcançada. */
  entity: string;
  through: string;
  table: string;
  /** O id do alcançado: a referência lida do registro da transição. */
  id: string;
  /** A referência vazia PULA a gravação — sem isso o `upsert` falharia o fluxo inteiro. */
  condition: string;
  /** O que o alcançado recebe; o valor já no escopo do fluxo. */
  set: { field: string; value: string }[];
  /** Sem o registro (excluído desde então), o passo recusa em vez de criar um com estes poucos campos. */
  updateOnly: true;
  steps: string[];
  body: string[];
  requiresKernel: string;
}

/**
 * O valor no escopo do fluxo: os campos do registro da transição sob a raiz dele, e a resposta do gesto
 * (`asks`) sob `event`, onde ela chega. Um literal passa intacto.
 */
const inRecordScope = (expression: string, recordRoot: string, parameterKeys: ReadonlySet<string>): string => {
  const roots = new Set(
    extractFieldExpressionDependencies(expression).filter((name) => !WORKFLOW_SCOPE_ROOTS.has(name)),
  );
  if (roots.size === 0) return expression;
  return expression.replace(
    /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(\.\s*)?\b([A-Za-z_][A-Za-z0-9_]*)\b/g,
    (token: string, member: string | undefined, name: string | undefined) => {
      if (member !== undefined || name === undefined || !roots.has(name)) return token;
      return parameterKeys.has(name) ? `${WORKFLOW_EVENT_ROOT}.${name}` : `${recordRoot}.${name}`;
    },
  );
};

/** A chave que reúne os efeitos que gravam o mesmo registro: a entidade como escrita, e o caminho. */
const referenceGroupKey = (effect: BehaviorEffect): string => `${effect.entity ?? ''}\u0000${effect.through ?? ''}`;

/** Os passos de cada grupo, na ordem — sem precisar da coleção, que só o validador resolve. */
const referenceWriteSteps = (transition: BehaviorTransition): string[] => {
  const groups = new Set(transition.effects.filter(writesThroughReference).map(referenceGroupKey));
  return [...groups].flatMap(() => [CONTROL_STEP_TYPES[0], 'map', 'upsert']);
};

/** As gravações no registro apontado de uma transição. `tableOf` resolve a entidade alcançada. */
export const referenceWritesOf = (
  transition: BehaviorTransition,
  tableOf: (entity: string) => string | undefined,
): ReferenceWrite[] => {
  const recordRoot = recordRootOf(transition.trigger);
  const parameterKeys = new Set((transition.asks ?? []).map((one) => one.key));
  const groups = new Map<string, ReferenceWrite>();
  transition.effects.forEach((effect, index) => {
    if (!writesThroughReference(effect)) return;
    const entity = effectEntity(effect, transition);
    const table = tableOf(entity);
    if (table === undefined) return;
    const key = referenceGroupKey(effect);
    const id = `${recordRoot}.${effect.through ?? ''}`;
    const group = groups.get(key) ?? {
      effects: [],
      entity,
      through: effect.through ?? '',
      table,
      id,
      condition: `not isEmpty(${id})`,
      set: [],
      updateOnly: true as const,
      steps: [CONTROL_STEP_TYPES[0]],
      body: ['map', 'upsert'],
      requiresKernel: UPSERT_UPDATE_ONLY_SINCE_KERNEL,
    };
    group.effects.push(index);
    group.set.push({ field: effect.field ?? '', value: inRecordScope(effect.value ?? '', recordRoot, parameterKeys) });
    groups.set(key, group);
  });
  return [...groups.values()];
};

/**
 * A chave que o plano propunha para o parâmetro de referência — a entidade com a inicial minúscula.
 *
 * @deprecated O plano deixou de usá-la: um parâmetro com esse nome só é preenchido pelo formulário de
 * `promptParameters`, e o botão que não o abre mandava o fluxo rodar sem ele — a condição falhava e o
 * fluxo era ignorado. O registro do botão chega sempre em `recordId`. Fica exportada porque é
 * superfície do SDK.
 */
export const referenceParameterKey = (entity: string): string =>
  entity.charAt(0).toLowerCase() + entity.slice(1);

export interface ActionRecordParameter {
  key: typeof ACTION_RECORD_PARAMETER;
  type: 'EntityReference';
  entityType: string;
}

export interface ActionReturnPlan {
  /** O `stepDefinitionId` do passo que responde. */
  step: 'map';
  declaredAs: string;
}

/**
 * A resposta do botão, escrita uma vez. O botão lê as saídas do ÚLTIMO passo executado; um `map` SEM
 * nome as publica na raiz, que é onde o botão procura. Sem ele, o fluxo grava tudo e o botão diz que
 * nada voltou.
 */
export const ACTION_RETURN_PLAN: ActionReturnPlan = {
  step: 'map',
  declaredAs: "a LAST step { stepDefinitionId: 'map', configuration: { map: { kind: 'Literal', value: { fields: "
    + "[{ name: 'status', value: 'SUCCESS' }, { name: 'actions', value: ['refresh'] }] } } } } with NO `name` — a "
    + "named map publishes { <name>: {...} } and the button finds nothing. A refusal inside the flow returns "
    + "status 'ERROR' with its message in the same kind of step, BEFORE an 'exit': the exit keeps the step before it "
    + 'as the answer',
};

/** As raízes do escopo de um fluxo: o resto não existe ali, e a expressão que o lê falha. */
const WORKFLOW_SCOPE_ROOTS = new Set(['event', 'actor', 'input', 'output']);

const WORKFLOW_EVENT_ROOT = 'event';

/**
 * Uma expressão sobre o registro em mãos, reescrita no escopo em que o FLUXO a avalia.
 *
 * O modelo escreve a guarda como a tela a escreveria — `total > 0`, `old.status` —, e o fluxo só tem
 * `event`, `input`, `output` e `actor` na raiz: o registro é `event.<campo>`. Copiada sem a reescrita,
 * a expressão falha, a condição conta como falsa e o fluxo é pulado sem passo nenhum rodar — o defeito
 * não aparece onde se erra, só na tela de Execuções do escritório.
 */
export const inWorkflowScope = (expression: string): string => {
  const roots = new Set(
    extractFieldExpressionDependencies(expression).filter((name) => !WORKFLOW_SCOPE_ROOTS.has(name)),
  );
  if (roots.size === 0) return expression;
  return expression.replace(
    /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(\.\s*)?\b([A-Za-z_][A-Za-z0-9_]*)\b/g,
    (token: string, member: string | undefined, name: string | undefined) =>
      member === undefined && name !== undefined && roots.has(name) ? `${WORKFLOW_EVENT_ROOT}.${name}` : token,
  );
};

/**
 * A tradução de UMA transição. Definição única — o validador e a resposta da tool leem daqui, para
 * que a checagem não responda sobre um mecanismo diferente do que vai ser escrito.
 *
 * A condição do workflow não é decoração: é ela que faz o ciclo convergir. Uma transição
 * `from -> to` com `from` diferente de `to` para de casar depois da própria gravação, e é por isso
 * que ela pode gravar no registro que a disparou sem laço — o mesmo motivo por que o recompute de
 * agregados é seguro, e por que `publishWorkflowEventOnEntityChange` não publica quando nada mudou.
 */
export const mapTransition = (
  transition: BehaviorTransition,
  stateField: string,
  collection: string,
): MappedTransition => {
  const trigger = transition.trigger;
  // Com espera, a guarda vai para a condição do fluxo: dentro de um nó de Condição a espera ficaria num
  // ramo, e só o nível principal pausa. É equivalente, porque a guarda só lê o registro em mãos.
  const waits = transition.effects.some((effect) => effect.kind === 'wait');
  const guardSteps = transition.guard && !waits ? [CONTROL_STEP_TYPES[0]] : [];
  const guardClause = waits && transition.guard ? ` and (${inWorkflowScope(transition.guard.expression)})` : '';
  // O efeito com `via` não é passo deste fluxo: ele é o fluxo de acompanhamento (`followUpOf`). O com
  // `through` é, mas vem antes do estado (`ReferenceWrite`).
  const effectSteps = transition.effects
    .filter((effect) => !isFanOut(effect) && !writesThroughReference(effect))
    .flatMap(stepsOfEffect);
  const deletes = trigger.kind === 'entity-event' && trigger.event === 'deleted';
  // Numa exclusão não há documento em que gravar o estado novo: o `upsert` que estava aqui
  // ressuscitaria o registro que a pessoa acabou de apagar, com um campo só.
  const stateSteps = isSelfLoop(transition) || deletes ? [] : ['upsert'];
  const permission = transition.permission === undefined ? {} : { permission: transition.permission };
  const steps = [...guardSteps, ...referenceWriteSteps(transition), ...stateSteps, ...effectSteps];
  const origins = originsOf(transition);
  const fromInEvent = stateIs(`${WORKFLOW_EVENT_ROOT}.${stateField}`, origins);

  if (trigger.kind === 'user-action') {
    // `workflow.called` não carrega o registro: o `from` que PARA a passagem é o da ação, e o do
    // fluxo resolve pelo registro do botão, que chega sempre em `recordId`.
    const parameter = ACTION_RECORD_PARAMETER;
    return {
      transition,
      ...permission,
      eventName: WORKFLOW_CALLED_EVENT,
      describable: DESCRIPTION_REQUIRED_EVENTS.includes(WORKFLOW_CALLED_EVENT),
      actionKey: trigger.action,
      workflowCondition: stateIs(`${WORKFLOW_EVENT_ROOT}.${parameter}.${stateField}`, origins),
      steps: [...steps, ACTION_RETURN_PLAN.step],
      recordParameter: { key: parameter, type: 'EntityReference', entityType: collection },
      returns: ACTION_RETURN_PLAN,
      fromCheck: {
        where: 'action-visibility',
        expression: stateIs(`record.${stateField}`, origins),
        requiresParameter: parameter,
      },
      supported: true,
    };
  }

  if (trigger.kind === 'entity-event') {
    // Numa exclusão o payload é a imagem ANTERIOR do documento, então o campo lido é o estado em que
    // ele estava; não há `old` nem `changeType` (o publicador só os põe em `.saved`).
    const note = deletes
      ? 'The payload of a delete is the before-image, so this reads the state it was in.'
      : isSelfLoop(transition)
        ? undefined
        : 'False after the write, which is what ends the cascade.';
    return {
      transition,
      ...permission,
      eventName: `${collection}.${trigger.event}`,
      describable: DESCRIPTION_REQUIRED_EVENTS.includes(`${collection}.${trigger.event}`),
      workflowCondition: `${fromInEvent}${guardClause}`,
      ...(note === undefined ? {} : { conditionNote: note }),
      steps,
      fromCheck: {
        where: 'workflow-condition',
        expression: fromInEvent,
        ...(deletes ? {} : {
          previousValue: `${WORKFLOW_EVENT_ROOT}.old.${stateField}`,
          creationTest: `${WORKFLOW_EVENT_ROOT}.changeType == "created"`,
        }),
      },
      supported: true,
    };
  }

  if (trigger.kind === 'decision') {
    // Não é um fluxo: é o ramo de um desfecho no fluxo da aprovação do `from` (`approvalWorkflowOf`).
    // A decisão é de UMA aprovação, e o validador recusa a lista aqui (`origins-invalid`).
    const [approvalState] = origins;
    return {
      transition,
      ...permission,
      eventName: `${collection}.${ENTITY_EVENT_ACTIONS[0]}`,
      describable: false,
      workflowCondition: enteringState(stateField, approvalState),
      conditionNote: `A branch of the approval workflow of "${approvalState}" (see approvals), where `
        + `output.${APPROVAL_STEP_NAME}.outcome == "${trigger.outcome}" — not a workflow of its own.`,
      steps: passageSteps(transition),
      approvalOf: approvalState,
      fromCheck: { where: 'workflow-condition', expression: enteringState(stateField, approvalState) },
      supported: true,
    };
  }

  if (trigger.kind === 'timeout') {
    // A espera para no NÍVEL PRINCIPAL; a passagem vai num ramo, só quando o prazo venceu.
    const entering = enteringOrigins(stateField, origins);
    return {
      transition,
      ...permission,
      eventName: `${collection}.${ENTITY_EVENT_ACTIONS[0]}`,
      describable: false,
      workflowCondition: entering,
      conditionNote: 'Entering the state starts the wait; a save that takes the record out of it ends the wait, and the '
        + 'passage only happens when the wait times out.',
      steps: [WAIT_FOR_STEP_ID, CONTROL_STEP_TYPES[0], ...passageSteps(transition)],
      timeoutWait: {
        stepName: TIMEOUT_STEP_NAME,
        eventName: `${collection}.${ENTITY_EVENT_ACTIONS[0]}`,
        recordId: `${WORKFLOW_EVENT_ROOT}.id`,
        until: stateIsNot(`${WORKFLOW_EVENT_ROOT}.${stateField}`, origins),
        timeoutInDays: timeoutDays(trigger.after) ?? 0,
        passesWhen: `output.${TIMEOUT_STEP_NAME}.timedOut == true`,
        requiresKernel: WORKFLOW_WAIT_FOR_SINCE_KERNEL,
      },
      fromCheck: { where: 'workflow-condition', expression: entering },
      supported: true,
    };
  }

  if (trigger.kind === 'date-reached') {
    // O evento É o registro, como numa gravação — sem `old` nem `changeType`. O `from` é conferido na
    // condição do fluxo, e gravar o `to` não volta a disparar: a gravação emite `.saved`, não a data.
    return {
      transition,
      ...permission,
      eventName: `${collection}.${DATE_REACHED_ACTION}`,
      dateReached: { field: trigger.field, offset: trigger.offset, ...(trigger.at === undefined ? {} : { at: trigger.at }) },
      describable: false,
      workflowCondition: `${fromInEvent}${guardClause}`,
      steps,
      fromCheck: { where: 'workflow-condition', expression: fromInEvent },
      supported: true,
    };
  }

  // O relógio não traz registro nenhum: o `from` vira o filtro da consulta, e a passagem roda por
  // registro, dentro do laço. Gravar o `to` tira o registro do filtro — é o que impede a volta seguinte
  // de passá-lo de novo.
  return {
    transition,
    ...permission,
    eventName: WORKFLOW_SCHEDULE_EVENT,
    schedule: { cron: trigger.when },
    describable: false,
    workflowCondition: '',
    conditionNote: 'A schedule carries no record: the `from` filters the query, and the loop runs the passage per record.',
    steps: ['query', CONTROL_STEP_TYPES[1], ...steps],
    // Várias origens são UM filtro `in` da consulta, não várias consultas.
    fromCheck: {
      where: 'query-filter',
      expression: origins.length === 1
        ? `${stateField} == "${origins[0]}"`
        : `${stateField} in [${origins.map((one) => `"${one}"`).join(', ')}]`,
    },
    supported: SCHEDULE_TRIGGER_SUPPORTED,
  };
};

/** Uma linha por transição, para quem lê o plano ou a resposta da tool. */
export const transitionSummary = (mapped: MappedTransition): string =>
  `${mapped.transition.entity}: ${originsOf(mapped.transition).join(' | ')} -> ${mapped.transition.to}`
  + ` on ${mapped.eventName || 'nothing'}`
  + (mapped.actionKey === undefined ? '' : ` (action "${mapped.actionKey}")`)
  + (mapped.permission === undefined ? '' : ` requiring ${mapped.permission}`);

/** A entidade que cada efeito da transição toca, sem repetição. */
export const effectTargets = (transition: BehaviorTransition): string[] =>
  [...new Set(transition.effects.map((effect) => effectEntity(effect, transition)))];
