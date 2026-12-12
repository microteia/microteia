import type { DomainAggregation, DomainIssue } from './domainModel';
import { malformedIssue, readAggregationOrderBy } from './domainModel';

/**
 * O MODELO DE COMPORTAMENTO — o irmão que faltava ao `domainModel.ts`.
 *
 * O modelo de domínio descreve a ESTRUTURA: quais entidades existem, o que cada campo significa,
 * como elas se ligam. Ele não diz o que ACONTECE. E enquanto ele não diz, o agente modela entidades
 * bonitas e espera que alguém peça "agora cria a automação X" — o que nunca chega, porque quem pediu
 * o sistema descreveu o comportamento na MESMA frase em que descreveu a estrutura: "uma venda nasce
 * em rascunho; ao confirmar, reserva estoque; só o gerente cancela venda faturada".
 *
 * As três metades do comportamento, e nenhuma é opcional na frase de negócio:
 *
 * - **O que acontece** — a transição de estado, e os efeitos dela.
 * - **Quando** — o gatilho: uma gravação, um gesto de pessoa, um relógio.
 * - **Quem pode** — a permissão, que é o único jeito de dizer "só o gerente" nesta plataforma.
 *
 * A disciplina é a do irmão, e por isso ele fica no mesmo diretório: vocabulário declarado em
 * arrays (a união sai deles), leitura tolerante que devolve problema em vez de exceção, detectores
 * num `Record` indexado pelo código, e a tradução para mecanismo real num arquivo só
 * (`behaviorMapping.ts`), que RECUSA alto o que a plataforma não tem.
 *
 * O que ele NÃO é: um segundo motor de workflow. Não há aqui execução, ordenação de passos nem
 * avaliação de expressão — a saída é declaração, e quem a consome são `WorkflowDefinition`,
 * `ActionDefinition`, `FieldRules` e `FieldAggregation`, que já existem.
 */

/** O nome da regra desta metade, escrito uma vez e citado por quem a aplica. */
export const A_STATE_IS_A_KEY =
  'A state is a key, never a label: the label is what the office renamed this morning.';

// ─── Vocabulário ──────────────────────────────────────────────────────────────

/**
 * De onde a transição vem.
 *
 * - `entity-event` — uma gravação ou exclusão da própria entidade. NÃO tem ator: ninguém a chamou.
 * - `user-action`  — um gesto de pessoa sobre um registro, que é a única forma de haver ator.
 * - `schedule`     — um relógio: `when` é cron. Vira consulta pelo `from` mais um laço.
 * - `date-reached` — uma data do PRÓPRIO registro chega (`field`, `offset` em dias, `at`). Vira
 *                    `<coleção>.dateReached`: o kernel acha os registros devidos, e cada um chega sozinho.
 */
export const TRIGGER_KINDS = ['entity-event', 'user-action', 'schedule', 'date-reached', 'decision', 'timeout'] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/**
 * O que um efeito FAZ. Cada valor mapeia para um passo do catálogo do kernel, ou — no caso de
 * `total` — para nenhum passo, o que é justamente o ponto dele.
 */
export const EFFECT_KINDS = [
  'set-field',
  'create-record',
  'update-record',
  'delete-record',
  'total',
  'notify',
  'call-automation',
  'wait',
  'generate-document',
  'portal-invite',
  'portal-revoke',
] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

/**
 * Sobre o que o invariante vale, e é o escopo que decide ONDE ele mora:
 *
 * - `field`      — uma regra do campo, avaliada a cada digitação E no caminho de gravação.
 * - `record`     — o registro inteiro, avaliado num ponto do fluxo, depois da gravação.
 * - `transition` — a passagem. E aqui o escopo não basta: ver `INVARIANT_ENFORCEMENTS`.
 * - `collection` — entre os registros da coleção: "não pode haver dois com o mesmo código". É o
 *   único escopo cujo mecanismo NÃO é uma expressão: ele vira uma CHAVE declarada
 *   (`entity.keys` / `field.unique`), porque uma expressão vê um registro e nunca consulta os
 *   outros. Quem o declara diz quais campos, e o gate cobra que a chave exista.
 *
 * O escopo `collection` não existia, e a ausência era a resposta certa enquanto a plataforma não
 * tinha restrição de unicidade em camada nenhuma. Passou a ter: a chave reserva o valor num
 * documento cujo id vem do próprio valor, e a criação desse documento é a trava. Ver "Chave primária
 * e chave única" no ARCHITECTURE.md.
 */
export const INVARIANT_SCOPES = ['field', 'record', 'transition', 'collection'] as const;
export type InvariantScope = (typeof INVARIANT_SCOPES)[number];

/**
 * O que o invariante FAZ quando reprova — a metade que faltava ao escopo `transition`.
 *
 * - `blocks` — recusa a passagem ANTES de ela acontecer. Só existe onde há caminho de gravação em
 *   que sentar: a regra do campo, que `FirebaseRecordRepository.applyRecordRules` LANÇA antes de
 *   escrever, e o gesto da pessoa — `disabledWhen`/`hiddenWhen` da ação, mais a condição do fluxo
 *   chamável, que é avaliada antes do `upsert` do próprio fluxo.
 * - `reacts` — o registro JÁ está gravado, e o que se interrompe é o que vem depois.
 *
 * A distinção não é sutileza de vocabulário: `scope: 'transition'` mapeava, sozinho, para o par
 * condição + `exit`, e prometia recusar a passagem. Num gatilho `entity-event` isso é falso —
 * `publishWorkflowEventOnEntityChange` é um `onDocumentWritten`, então quando o evento existe a
 * escrita já foi confirmada e nada a desfaz. A invariante que precisava impedir interrompia apenas
 * o resto do fluxo, e quem leu o plano leu "recusa a passagem".
 */
export const INVARIANT_ENFORCEMENTS = ['blocks', 'reacts'] as const;
export type InvariantEnforcement = (typeof INVARIANT_ENFORCEMENTS)[number];

/**
 * O `enforcement` que o ESCOPO já decide sozinho; `undefined` quando é a declaração que decide.
 *
 * `field` bloqueia porque a regra do campo está no caminho de gravação. `record` reage porque o
 * mecanismo dele é um PASSO (`validate-object`), e um passo roda dentro de um fluxo — depois da
 * escrita que o disparou. `transition` depende do gatilho, e é por isso que ele é declarado.
 */
export const enforcementOfScope = (scope: InvariantScope): InvariantEnforcement | undefined => {
  if (scope === 'field') return 'blocks';
  if (scope === 'record') return 'reacts';
  // A chave bloqueia, e bloqueia mais cedo que qualquer regra: a gravação é recusada pelo próprio
  // Firestore, no mesmo lote — não há instante em que o registro duplicado existiu.
  if (scope === 'collection') return 'blocks';
  return undefined;
};

// ─── O modelo ─────────────────────────────────────────────────────────────────

/**
 * Uma opção do estado. A IDENTIDADE é a `key`, e o `label` é texto que o escritório renomeia sem
 * avisar ninguém — `CustomFieldOption` já é assim, e esta plataforma já foi mordida por comparar o
 * rótulo. Uma transição que compara `label` funciona no dia em que foi escrita e para de funcionar
 * na primeira tradução, sem sintoma nenhum.
 */
export interface BehaviorStateOption {
  key: string;
  label: string;
}

/**
 * A máquina de estados de UMA entidade: o campo que guarda o estado e as opções que ele admite.
 *
 * `lookup` é o nome da lista que serve o campo, e não é enfeite: opção de `select` só tem onde morar
 * num pacote quando existe uma lista (`LookupModuleTemplate.options`, semeada uma vez). Sem ela as
 * `options` daqui não chegam a artefato nenhum.
 */
export interface BehaviorState {
  entity: string;
  /** A chave do campo de estado, no próprio registro. */
  field: string;
  /** A lista de opções que serve o campo. */
  lookup?: string;
  options: BehaviorStateOption[];
  /** A `key` com que o registro nasce. */
  initial?: string;
  /** As `key`s de onde não se sai — declaradas, porque "sem saída" e "fim" se escrevem igual. */
  terminal?: string[];
}

export type BehaviorTrigger =
  | { kind: 'entity-event'; event: 'saved' | 'deleted' }
  /**
   * `turnsOn`: com outra transição inversa na mesma `action`, as duas são UM interruptor, e esta é a que o
   * liga — o botão mostra ligado no `to` dela.
   */
  | { kind: 'user-action'; action: string; turnsOn?: boolean }
  | { kind: 'schedule'; when: string }
  | { kind: 'date-reached'; field: string; offset: string; at?: string }
  /** O desfecho da aprovação declarada no `from` — `approved`, `rejected` ou `expired`. */
  | { kind: 'decision'; outcome: string }
  /** O registro ficou no `from` por este tempo sem sair dele — `15d`. */
  | { kind: 'timeout'; after: string };

/**
 * A condição que autoriza a passagem. É uma EXPRESSÃO sobre o registro em mãos, e só sobre ele: a
 * condição de um passo não consulta o banco. Ver `behavior.guard.needs-other-records`.
 */
export interface BehaviorGuard {
  expression: string;
}

export interface BehaviorEffect {
  kind: EffectKind;
  /** A entidade tocada. Ausente = a própria entidade da transição. */
  entity?: string;
  /**
   * O campo gravado, em `set-field`, `create-record`, `update-record` e `total`. Em `portal-invite` e
   * `portal-revoke`, o campo do registro que guarda o endereço do convidado.
   */
  field?: string;
  /** O valor ou a expressão gravada. Em `total` é ERRO — o total não é expressão. */
  value?: string;
  /** `total`: o agregado, na mesma forma que o modelo de domínio já declara. */
  aggregation?: DomainAggregation;
  /** `call-automation`: o nome da outra transição chamada. */
  target?: string;
  /**
   * `wait`: quanto esperar antes dos efeitos SEGUINTES (`30m`, `4h`, `2d`). Os anteriores rodam na hora. Os
   * seguintes veem o registro como estava na passagem — a espera não reconfere o estado.
   */
  duration?: string;
  /**
   * `generate-document`: a CHAVE do modelo de documento preenchido com o registro da transição — o
   * modelo nomeia a tela, e por isso o registro é sempre o da própria entidade.
   */
  template?: string;
  /** `generate-document`: `pdf` (padrão) ou `docx`. */
  output?: string;
  /**
   * `notify`: o título e o corpo que o destinatário lê, em inglês. O passo exige os dois; numa
   * extensão eles viram referência e o texto vai para o pacote `en`.
   */
  title?: string;
  message?: string;
  /**
   * `update-record` ou `delete-record` em OUTRA entidade: o campo de referência dela que aponta para o
   * registro da transição — o mesmo `via` do agregado. É o que diz QUAIS registros: os que apontam para
   * este. Na exclusão, só vale para o filho que o registro POSSUI (`composition`).
   */
  via?: string;
  /** Com `via`: o recorte por valor fixo, campo → valor, só igualdade. */
  where?: Record<string, string | number | boolean>;
  /**
   * `update-record` em OUTRA entidade: o caminho de referências SIMPLES que sai do registro da transição e
   * chega a um registro de `entity` — `registration`, ou `domain.registration`. É o lado "um" de um
   * muitos-para-um: o registro é sempre um, e o id dele já está no registro em mãos. O `via` lê do lado do
   * alvo; o `through`, do lado da transição.
   */
  through?: string;
  /**
   * `portal-invite`: o papel do convidado NESTE registro — a chave que a condição da tela compara em
   * `actor.portalRoles`. Ausente, o convite não mexe no papel.
   */
  role?: string;
}

/** O efeito que grava no registro APONTADO por uma referência da transição — passos do próprio fluxo. */
export const writesThroughReference = (effect: BehaviorEffect): boolean =>
  effect.kind === 'update-record' && effect.through !== undefined && effect.via === undefined;

/** O efeito que alcança os registros de uma relação — vira um fluxo de acompanhamento, não um passo. */
export const isFanOut = (effect: BehaviorEffect): boolean =>
  (effect.kind === 'update-record' || effect.kind === 'delete-record') && effect.via !== undefined;

/** O que uma pergunta do gesto aceita — cada um vira um tipo de parâmetro do fluxo. */
export const ASK_TYPES = ['text', 'number', 'date', 'boolean', 'option', 'reference'] as const;
export type AskType = (typeof ASK_TYPES)[number];

/**
 * O que o gesto PERGUNTA antes de disparar — "cancelar pede o motivo". Vira parâmetro do fluxo, e a
 * ação abre o formulário dele (`promptParameters`). A resposta é lida pela chave nos efeitos.
 */
export interface BehaviorAsk {
  key: string;
  /** O rótulo do campo do formulário, em inglês. */
  label: string;
  type: AskType;
  required?: boolean;
  /** A expressão que pré-preenche a resposta, no escopo da ação: os campos do registro na raiz. */
  default?: string;
  /** `option`: a lista do modelo de onde a resposta sai. */
  lookup?: string;
  /** `reference`: a entidade apontada. */
  target?: string;
}

export interface BehaviorTransition {
  /** Obrigatório: é por ele que um invariante de transição e um efeito a citam. */
  name: string;
  /**
   * A frase que descreve o que esta passagem FAZ, em linguagem de negócio.
   *
   * Não é documentação: é a `description` do fluxo, e há um mecanismo que a EXIGE. O passo
   * `ai-detect-workflow` monta os candidatos com `findEnabledByEvent(tenantId, 'workflow.called')` e
   * então descarta todo fluxo cuja descrição esteja vazia — o filtro está no passo e outra vez no
   * serviço de detecção. Um fluxo chamável sem descrição instala, roda quando alguém aperta o botão,
   * e é invisível para a única superfície que o escolheria sozinho. Ver `describableTransition`.
   */
  description?: string;
  entity: string;
  /**
   * A `key` de origem — ou as várias de onde o MESMO gesto parte ("concluir" de `todo` ou de `doing`).
   * Uma lista é UMA passagem: uma ação, um fluxo, e a comparação com a origem vira "qualquer uma
   * destas". Antes da #139 o modelo dizia isso com duas transições na mesma chave de ação, e a #98
   * passou a recusar a chave dividida que não é interruptor — com razão, porque o plano emitia duas
   * ações com a mesma `key`. Leia sempre por `originsOf`.
   */
  from: string | string[];
  /** A `key` de destino. Igual a `from` = "ao gravar, faça isto e continue onde estava". */
  to: string;
  trigger: BehaviorTrigger;
  guard?: BehaviorGuard;
  effects: BehaviorEffect[];
  /**
   * O ator que a REGRA DE NEGÓCIO nomeou, nas palavras dela ("o gerente", "o financeiro").
   *
   * Ele existe para que a ausência da permissão seja VERIFICÁVEL. Decidir se "o gerente" é uma
   * permissão nova ou uma que já existe é julgamento, e julgamento fica como instrução ao modelo;
   * mas nomear um ator e não dizer o que se pergunta a ele é comparação, e é aqui que ela é feita.
   */
  actor?: string;
  /** O identificador da permissão (`recurso.acao`), nunca o de um perfil. */
  permission?: string;
  /**
   * A passagem NÃO se desfaz: nenhuma cadeia de transições leva de `to` de volta a `from`. Não é o
   * mesmo que `terminal` — aquele diz que o estado não tem saída; este, que o gesto pede confirmação e
   * aparece como destrutivo. Exige `confirm`, e só existe num gesto de pessoa.
   */
  irreversible?: boolean;
  /** A pergunta que o botão faz antes de disparar, em inglês. Sozinha, sem `irreversible`, também vale. */
  confirm?: string;
  /** O que o gesto pergunta à pessoa antes de disparar. Só num gatilho de pessoa. */
  asks?: BehaviorAsk[];
}

export interface BehaviorInvariant {
  scope: InvariantScope;
  entity: string;
  /** Obrigatório em `scope: 'field'`. */
  field?: string;
  /** Obrigatório em `scope: 'transition'`: o `name` da transição. */
  transition?: string;
  /**
   * Obrigatório em `scope: 'collection'`: o `name` da CHAVE que faz a regra valer. É a única
   * invariante que não vira expressão — ela aponta para uma declaração, e o gate cobra que a
   * declaração exista. Sem isso, "não pode haver dois com o mesmo código" voltaria a ser prosa.
   */
  key?: string;
  /**
   * Obrigatório em `scope: 'transition'`: recusa a passagem, ou reage a ela já feita. Nos outros
   * escopos o mecanismo já responde — ver `enforcementOfScope`.
   */
  enforcement?: InvariantEnforcement;
  expression: string;
  /** A frase que a pessoa lê quando a regra reprova. */
  message: string;
}

/**
 * O PEDIDO DE APROVAÇÃO de um estado: ao entrar nele, o registro espera que quem tem `permission`
 * decida. As transições que saem dele com gatilho `decision` são os desfechos.
 */
export interface BehaviorApproval {
  entity: string;
  /** A chave do estado que espera a decisão. */
  state: string;
  /** O título da tarefa, em inglês. */
  title: string;
  /** O texto da tarefa, em inglês. */
  message?: string;
  /** Quem a tem decide (`recurso.acao`). */
  permission: string;
  /** O prazo; vencido, o desfecho é `expired`. */
  dueInDays?: number;
}

export interface BehaviorModel {
  states: BehaviorState[];
  transitions: BehaviorTransition[];
  invariants: BehaviorInvariant[];
  approvals?: BehaviorApproval[];
}

/** A `key` do estado de uma entidade, ou `undefined` quando ela não tem máquina de estados. */
export const stateOfEntity = (
  behavior: BehaviorModel | undefined,
  entity: string,
): BehaviorState | undefined => behavior?.states.find((one) => one.entity === entity);

/** A entidade que o efeito toca: a dele, quando declarada; a da transição, quando não. */
export const effectEntity = (effect: BehaviorEffect, transition: BehaviorTransition): string =>
  effect.entity?.trim() || transition.entity;

/** As origens da transição, sem repetição — a forma de ler `from`, seja ele uma chave ou uma lista. */
export const originsOf = (transition: Pick<BehaviorTransition, 'from'>): string[] =>
  [...new Set(typeof transition.from === 'string' ? [transition.from] : transition.from)];

/** As origens como as mensagens as citam: `"todo"`, ou `"todo" or "doing"`. */
export const originsText = (transition: Pick<BehaviorTransition, 'from'>): string =>
  originsOf(transition).map((one) => `"${one}"`).join(' or ');

/**
 * Um laço declarado de propósito — "ao gravar, faça isto e continue onde estava". Só com UMA origem: a
 * lista que contém o destino misturaria um laço com uma passagem, e o validador a recusa.
 */
export const isSelfLoop = (transition: BehaviorTransition): boolean => {
  const origins = originsOf(transition);
  return origins.length === 1 && origins[0] === transition.to;
};

// ─── Leitura tolerante ────────────────────────────────────────────────────────

/**
 * O comportamento chega do mesmo lugar que o domínio — um LLM —, então chega torto pelos mesmos
 * motivos, e a resposta é a mesma: problema em vez de exceção, e o resto do modelo segue sendo lido.
 * Uma transição malformada no meio não pode calar as outras nove.
 */
const bad = (message: string, suggestion: string, entity?: string, field?: string): DomainIssue =>
  malformedIssue('behavior.model.malformed', message, suggestion, entity, field);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const strList = (value: unknown): string[] =>
  (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string').map((one) => one.trim()) : []);

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;

const readOption = (raw: unknown, entity: string, issues: DomainIssue[]): BehaviorStateOption | null => {
  if (!isRecord(raw)) {
    issues.push(bad('A state option must be an object.', 'Each option is { key, label }.', entity));
    return null;
  }
  const key = str(raw.key);
  if (key === undefined) {
    issues.push(bad(
      'A state option has no "key".',
      `${A_STATE_IS_A_KEY} The label may be missing; the key may not.`,
      entity,
    ));
    return null;
  }
  return { key, label: str(raw.label) ?? key };
};

const readState = (raw: unknown, issues: DomainIssue[]): BehaviorState | null => {
  if (!isRecord(raw)) {
    issues.push(bad('A state must be an object.', 'Each entry of "states" is { entity, field, options }.'));
    return null;
  }
  const entity = str(raw.entity);
  const field = str(raw.field);
  if (entity === undefined || field === undefined) {
    issues.push(bad(
      'A state declaration is missing "entity" or "field".',
      'A state machine belongs to one entity and lives in one field of it.',
      entity,
      field,
    ));
    return null;
  }
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map((one) => readOption(one, entity, issues))
    .filter((one): one is BehaviorStateOption => one !== null);

  const state: BehaviorState = { entity, field, options };
  if (str(raw.lookup) !== undefined) state.lookup = str(raw.lookup) as string;
  if (str(raw.initial) !== undefined) state.initial = str(raw.initial) as string;
  const terminal = strList(raw.terminal).filter((one) => one !== '');
  if (terminal.length > 0) state.terminal = terminal;
  return state;
};

const readTrigger = (raw: unknown, name: string, issues: DomainIssue[]): BehaviorTrigger | null => {
  if (!isRecord(raw)) {
    issues.push(bad(
      `Transition "${name}" has no "trigger".`,
      `A transition without a trigger never happens. Use one of: ${TRIGGER_KINDS.join(', ')}.`,
    ));
    return null;
  }
  const kind = oneOf(raw.kind, TRIGGER_KINDS);
  if (kind === undefined) {
    issues.push(bad(
      `Transition "${name}" has an unknown trigger kind.`,
      `Use one of: ${TRIGGER_KINDS.join(', ')}. "entity-event" is a save or a delete, "user-action" is a person `
      + 'pressing something, "schedule" is a clock, "date-reached" is a date of the record arriving, "decision" is the '
      + 'outcome of the approval of `from`, "timeout" is the record staying in `from` too long.',
    ));
    return null;
  }
  if (kind === 'entity-event') {
    const event = oneOf(raw.event, ['saved', 'deleted'] as const) ?? 'saved';
    return { kind, event };
  }
  if (kind === 'user-action') {
    const action = str(raw.action);
    if (action === undefined) {
      issues.push(bad(
        `Transition "${name}" is triggered by a person and does not say by WHICH gesture.`,
        'Give the trigger an "action" key — it becomes the key of the record action the person presses.',
      ));
      return null;
    }
    return { kind, action, ...(raw.turnsOn === true ? { turnsOn: true } : {}) };
  }
  if (kind === 'date-reached') {
    const field = str(raw.field);
    if (field === undefined) {
      issues.push(bad(
        `Transition "${name}" happens when a date arrives and does not say WHICH date.`,
        'Give the trigger a "field" — the date field of the entity it watches — and an "offset" in days: "-3d" three '
        + 'days before, "0d" on the day, "+1d" the day after.',
      ));
      return null;
    }
    const at = str(raw.at);
    return { kind, field, offset: str(raw.offset) ?? '0d', ...(at === undefined ? {} : { at }) };
  }
  if (kind === 'decision') return { kind, outcome: str(raw.outcome) ?? '' };
  if (kind === 'timeout') return { kind, after: str(raw.after) ?? '' };
  return { kind, when: str(raw.when) ?? '' };
};

const readApproval = (raw: unknown, issues: DomainIssue[]): BehaviorApproval | null => {
  const entity = isRecord(raw) ? str(raw.entity) : undefined;
  const state = isRecord(raw) ? str(raw.state) : undefined;
  if (!isRecord(raw) || entity === undefined || state === undefined) {
    issues.push(bad(
      'An approval is missing its entity or its state.',
      'Each entry of "approvals" is { entity, state, title, permission, dueInDays? }.',
      entity,
    ));
    return null;
  }
  const approval: BehaviorApproval = { entity, state, title: str(raw.title) ?? '', permission: str(raw.permission) ?? '' };
  if (str(raw.message) !== undefined) approval.message = str(raw.message) as string;
  if (typeof raw.dueInDays === 'number') approval.dueInDays = raw.dueInDays;
  return approval;
};

const readEffect = (raw: unknown, name: string, issues: DomainIssue[]): BehaviorEffect | null => {
  if (!isRecord(raw)) {
    issues.push(bad(`An effect of "${name}" is not an object.`, 'Each effect is { kind, ... }.'));
    return null;
  }
  const kind = oneOf(raw.kind, EFFECT_KINDS);
  if (kind === undefined) {
    issues.push(bad(
      `An effect of "${name}" has an unknown kind.`,
      `Use one of: ${EFFECT_KINDS.join(', ')}.`,
    ));
    return null;
  }
  const effect: BehaviorEffect = { kind };
  if (str(raw.entity) !== undefined) effect.entity = str(raw.entity) as string;
  if (str(raw.field) !== undefined) effect.field = str(raw.field) as string;
  if (str(raw.value) !== undefined) effect.value = str(raw.value) as string;
  if (str(raw.target) !== undefined) effect.target = str(raw.target) as string;
  if (str(raw.duration) !== undefined) effect.duration = str(raw.duration) as string;
  if (str(raw.template) !== undefined) effect.template = str(raw.template) as string;
  if (str(raw.output) !== undefined) effect.output = str(raw.output) as string;
  if (str(raw.title) !== undefined) effect.title = str(raw.title) as string;
  if (str(raw.message) !== undefined) effect.message = str(raw.message) as string;
  if (str(raw.via) !== undefined) effect.via = str(raw.via) as string;
  if (str(raw.through) !== undefined) effect.through = str(raw.through) as string;
  if (str(raw.role) !== undefined) effect.role = str(raw.role) as string;
  if (isRecord(raw.where)) {
    effect.where = Object.fromEntries(Object.entries(raw.where).filter((entry): entry is [string, string | number | boolean] =>
      ['string', 'number', 'boolean'].includes(typeof entry[1])));
  }
  if (isRecord(raw.aggregation)) {
    const from = str(raw.aggregation.from);
    const via = str(raw.aggregation.via);
    const op = str(raw.aggregation.op);
    if (from !== undefined && via !== undefined && op !== undefined) {
      effect.aggregation = {
        from,
        via,
        op: op as DomainAggregation['op'],
        ...(str(raw.aggregation.field) === undefined ? {} : { field: str(raw.aggregation.field) as string }),
        ...(str(raw.aggregation.filter) === undefined ? {} : { filter: str(raw.aggregation.filter) as string }),
        ...(Array.isArray(raw.aggregation.orderBy) ? { orderBy: readAggregationOrderBy(raw.aggregation.orderBy) } : {}),
      };
    }
  }
  return effect;
};

const readTransition = (raw: unknown, issues: DomainIssue[]): BehaviorTransition | null => {
  if (!isRecord(raw)) {
    issues.push(bad('A transition must be an object.', 'Each entry is { name, entity, from, to, trigger, effects }.'));
    return null;
  }
  const name = str(raw.name);
  const entity = str(raw.entity);
  const to = str(raw.to);
  if (Array.isArray(raw.from) && (raw.from.length === 0 || strList(raw.from).filter((one) => one !== '').length !== raw.from.length)) {
    issues.push(bad(
      `The "from" list of "${name ?? '?'}" is empty or holds something that is not a state key.`,
      `"from" is one key, or a non-empty list of keys when the same gesture leaves several states. ${A_STATE_IS_A_KEY}`,
      entity,
    ));
    return null;
  }
  // Uma lista de um é a chave: o resto do SDK não precisa distinguir `["todo"]` de `"todo"`.
  const origins = Array.isArray(raw.from) ? strList(raw.from) : undefined;
  const from = origins === undefined ? str(raw.from) : origins.length === 1 ? origins[0] : origins;
  if (name === undefined || entity === undefined || from === undefined || to === undefined) {
    issues.push(bad(
      `A transition is missing name, entity, from or to (${name ?? '?'}).`,
      `The four are what make it one definition instead of a hint. ${A_STATE_IS_A_KEY}`,
      entity,
    ));
    return null;
  }
  const trigger = readTrigger(raw.trigger, name, issues);
  if (trigger === null) return null;

  const transition: BehaviorTransition = {
    name,
    entity,
    from,
    to,
    trigger,
    effects: (Array.isArray(raw.effects) ? raw.effects : [])
      .map((one) => readEffect(one, name, issues))
      .filter((one): one is BehaviorEffect => one !== null),
  };
  if (isRecord(raw.guard) && str(raw.guard.expression) !== undefined) {
    transition.guard = { expression: str(raw.guard.expression) as string };
  } else if (str(raw.guard) !== undefined) {
    transition.guard = { expression: str(raw.guard) as string };
  }
  if (str(raw.description) !== undefined) transition.description = str(raw.description) as string;
  if (str(raw.actor) !== undefined) transition.actor = str(raw.actor) as string;
  if (str(raw.permission) !== undefined) transition.permission = str(raw.permission) as string;
  if (raw.irreversible === true) transition.irreversible = true;
  if (str(raw.confirm) !== undefined) transition.confirm = str(raw.confirm) as string;
  if (Array.isArray(raw.asks)) {
    const asks = raw.asks.map((one) => readAsk(one, name, issues)).filter((one): one is BehaviorAsk => one !== null);
    if (asks.length > 0) transition.asks = asks;
  }
  return transition;
};

const readAsk = (raw: unknown, name: string, issues: DomainIssue[]): BehaviorAsk | null => {
  const key = isRecord(raw) ? str(raw.key) : undefined;
  const type = isRecord(raw) ? oneOf(raw.type, ASK_TYPES) : undefined;
  if (!isRecord(raw) || key === undefined || type === undefined) {
    issues.push(bad(
      `A question of "${name}" is missing its key or has an unknown type.`,
      `Each entry of "asks" is { key, label, type } — type one of: ${ASK_TYPES.join(', ')}.`,
    ));
    return null;
  }
  const ask: BehaviorAsk = { key, label: str(raw.label) ?? '', type };
  if (raw.required === true) ask.required = true;
  if (str(raw.default) !== undefined) ask.default = str(raw.default) as string;
  if (str(raw.lookup) !== undefined) ask.lookup = str(raw.lookup) as string;
  if (str(raw.target) !== undefined) ask.target = str(raw.target) as string;
  return ask;
};

const readInvariant = (raw: unknown, issues: DomainIssue[]): BehaviorInvariant | null => {
  if (!isRecord(raw)) {
    issues.push(bad('An invariant must be an object.', 'Each entry is { scope, entity, expression, message }.'));
    return null;
  }
  const scope = oneOf(raw.scope, INVARIANT_SCOPES);
  const entity = str(raw.entity);
  // O escopo `collection` é o único sem expressão: o mecanismo dele é uma CHAVE declarada, e uma
  // expressão ali seria decorativa — nada a avaliaria. Exigi-la faria quem declara escrever uma
  // frase que o gate aceita e o runtime ignora, que é a pior combinação possível.
  const expression = str(raw.expression) ?? (scope === 'collection' ? '' : undefined);
  if (scope === undefined || entity === undefined || expression === undefined) {
    issues.push(bad(
      `An invariant is missing scope, entity or expression (${entity ?? '?'}).`,
      `scope: ${INVARIANT_SCOPES.join(' | ')}, and scope "transition" also needs enforcement: `
      + `${INVARIANT_ENFORCEMENTS.join(' | ')}. Scope "collection" is the one that compares records — `
      + 'it becomes a declared KEY on the entity, never an expression.',
      entity,
    ));
    return null;
  }
  const invariant: BehaviorInvariant = { scope, entity, expression, message: str(raw.message) ?? '' };
  if (str(raw.field) !== undefined) invariant.field = str(raw.field) as string;
  if (str(raw.key) !== undefined) invariant.key = str(raw.key) as string;
  if (str(raw.transition) !== undefined) invariant.transition = str(raw.transition) as string;
  const enforcement = oneOf(raw.enforcement, INVARIANT_ENFORCEMENTS);
  if (enforcement !== undefined) invariant.enforcement = enforcement;
  return invariant;
};

/**
 * Lê o comportamento de dentro do modelo. Devolve `undefined` quando não há bloco `behavior` — a
 * ausência é legítima: um cadastro sem estado é um cadastro, não um modelo incompleto.
 */
export const parseBehaviorModel = (raw: unknown, issues: DomainIssue[]): BehaviorModel | undefined => {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) {
    issues.push(bad(
      '"behavior" must be an object.',
      'It is { states, transitions, invariants } — read microteia://domain-model/schema.',
    ));
    return undefined;
  }
  const model: BehaviorModel = {
    states: (Array.isArray(raw.states) ? raw.states : [])
      .map((one) => readState(one, issues))
      .filter((one): one is BehaviorState => one !== null),
    transitions: (Array.isArray(raw.transitions) ? raw.transitions : [])
      .map((one) => readTransition(one, issues))
      .filter((one): one is BehaviorTransition => one !== null),
    invariants: (Array.isArray(raw.invariants) ? raw.invariants : [])
      .map((one) => readInvariant(one, issues))
      .filter((one): one is BehaviorInvariant => one !== null),
  };
  const approvals = (Array.isArray(raw.approvals) ? raw.approvals : [])
    .map((one) => readApproval(one, issues))
    .filter((one): one is BehaviorApproval => one !== null);
  if (approvals.length > 0) model.approvals = approvals;
  return model;
};
