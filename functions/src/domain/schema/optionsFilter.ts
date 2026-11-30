// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/optionsFilter.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/optionsFilter.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { getValueAtPath, parsePath } from './pathResolver';
import { evaluateResolvedPredicate, startsWithValue } from './predicateMatch';
import type { CustomFieldValue, FieldDefinition } from '../entities/entitySchemas';

/**
 * O filtro das OPÇÕES de um campo pelo que o formulário já tem: a raça pelo tipo do animal, a cidade
 * pelo estado, o tipo de notícia pelo prefixo da região. Uma capacidade só para os dois campos que
 * oferecem opções — a referência filtra os registros da tela apontada, a lista filtra as próprias
 * opções —, porque a pergunta é a mesma e duas formas de escrevê-la divergiriam no primeiro operador.
 *
 * É regra de FORMULÁRIO, e só dele. Quem grava por outro caminho (automação, importação, agente)
 * responde pelo valor que grava: o filtro diz o que o formulário oferece, não o que o registro admite.
 *
 * O operador é um subconjunto do `QueryOperator`, mais `startsWith`. Ordem (`lt`, `gte`) não entra
 * porque não filtra opção que ninguém digitou; `startsWith` entra porque uma lista do escritório só
 * tem chave e rótulo, e o prefixo da chave é como ela costuma ser agrupada.
 */
export type OptionsFilterOperator = 'eq' | 'neq' | 'in' | 'contains' | 'startsWith';

export const OPTIONS_FILTER_OPERATORS: readonly OptionsFilterOperator[] = ['eq', 'neq', 'in', 'contains', 'startsWith'];

/**
 * O kernel em que o formulário passou a aplicar o filtro. Não é cobrado do pacote: um kernel anterior
 * só oferece todas as opções, sem gravar nada que o filtro impediria fora do formulário.
 */
export const OPTIONS_FILTER_SINCE_KERNEL = '2.104.0';

export type OptionsFilterLiteral = string | number | boolean | string[];

/**
 * De onde vem o valor comparado: um campo do registro em edição — que pode atravessar uma referência,
 * `cliente.cidade` —, ou um valor fixo.
 */
export type OptionsFilterValue = { field: string } | { literal: OptionsFilterLiteral };

export interface OptionsFilterPredicate {
  /**
   * O que se lê da OPÇÃO. Numa referência, um campo da tela apontada; numa lista, `key` ou `label`
   * (`LOOKUP_OPTION_FILTER_PATHS`).
   */
  path: string;
  op: OptionsFilterOperator;
  value: OptionsFilterValue;
}

export interface OptionsFilterSpec {
  /** Conjunção: a opção é oferecida quando passa em todos. */
  where: OptionsFilterPredicate[];
}

/**
 * O que uma opção de lista expõe ao filtro. `label` é o rótulo NO IDIOMA de quem lê: numa opção fixa,
 * a mesma lista responde diferente em outro idioma — e por isso `key`, que é o valor gravado, é o
 * caminho a preferir.
 */
export const LOOKUP_OPTION_FILTER_PATHS = ['key', 'label'] as const;

interface ResolvedOptionsFilterPredicate {
  path: string;
  op: OptionsFilterOperator;
  value: unknown;
}

/**
 * O filtro com os valores do formulário já lidos. `blocked` é a origem vazia: enquanto o campo de que
 * a lista depende não tem valor, não há opção a oferecer — o mesmo vazio de qualquer lista sem itens.
 */
export interface ResolvedOptionsFilter {
  blocked: boolean;
  predicates: ResolvedOptionsFilterPredicate[];
}

const isEmptyValue = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

const topLevelKey = (path: string): string => {
  const first = parsePath(path)[0];
  return first?.kind === 'key' ? first.name : '';
};

/** As chaves de topo do formulário de que o filtro depende — o que, mudando, pode invalidar a escolha. */
export const optionsFilterSourceKeys = (spec: OptionsFilterSpec | null | undefined): string[] => {
  const keys = new Set<string>();
  for (const predicate of spec?.where ?? []) {
    if ('field' in predicate.value) {
      const key = topLevelKey(predicate.value.field);
      if (key) keys.add(key);
    }
  }
  return [...keys];
};

/** `null` é "sem filtro": a declaração ausente ou vazia oferece tudo, como sempre ofereceu. */
export const resolveOptionsFilter = (
  spec: OptionsFilterSpec | null | undefined,
  scope: Record<string, unknown>,
): ResolvedOptionsFilter | null => {
  const where = spec?.where ?? [];
  if (where.length === 0) return null;
  const predicates: ResolvedOptionsFilterPredicate[] = [];
  for (const predicate of where) {
    const value = 'field' in predicate.value
      ? getValueAtPath(scope, parsePath(predicate.value.field))
      : predicate.value.literal;
    if (isEmptyValue(value)) return { blocked: true, predicates: [] };
    predicates.push({ path: predicate.path, op: predicate.op, value });
  }
  return { blocked: false, predicates };
};

export const matchesOptionsFilter = (
  candidate: Record<string, unknown>,
  filter: ResolvedOptionsFilter,
): boolean => {
  if (filter.blocked) return false;
  return filter.predicates.every((predicate) => {
    if (predicate.op === 'startsWith') {
      return startsWithValue(getValueAtPath(candidate, parsePath(predicate.path)), predicate.value);
    }
    return evaluateResolvedPredicate(candidate, { path: predicate.path, op: predicate.op, value: predicate.value });
  });
};

/**
 * O mínimo que estas funções leem de um campo — o do escritório (`FieldDefinition`) e o do formulário do
 * portal, cujo `type` chega como texto.
 */
export interface OptionsFilterField {
  key: string;
  type?: string;
  optionsFilter?: OptionsFilterSpec | null;
}

/**
 * O filtro que vale para um campo NESTE formulário. A condição que depende de campo ausente do
 * formulário não é aplicada: é o caso do átomo `FieldInput`, que desenha um campo sozinho — esconder
 * todas as opções porque o formulário não tem a origem seria responder por um valor que ninguém leu.
 *
 * Só ELA cai, e não o filtro inteiro (#65): a condição `literal` e a que lê um campo presente não
 * dependem do que falta, e descartá-las oferecia toda a coleção — o filtro existe para tirar escolhas
 * erradas, e falhar aberto é a direção insegura.
 */
export const formOptionsFilter = (
  field: OptionsFilterField,
  formKeys: ReadonlySet<string>,
  scope: Record<string, unknown>,
): ResolvedOptionsFilter | null => {
  if (field.type !== 'reference' && field.type !== 'select') return null;
  const spec = field.optionsFilter;
  if (!spec?.where?.length) return null;
  const answerable = spec.where.filter((predicate) =>
    !('field' in predicate.value) || formKeys.has(topLevelKey(predicate.value.field)));
  return resolveOptionsFilter({ ...spec, where: answerable }, scope);
};

/**
 * Lê a opção que um valor gravado designa: o registro apontado, ou `{ key, label }` da lista. `null`
 * quando ela não é conhecida aqui — o registro ainda não carregou, a opção saiu da lista.
 */
export type OptionsFilterCandidateOf<F extends OptionsFilterField = FieldDefinition> =
  (field: F, value: string) => Record<string, unknown> | null;

/**
 * O valor do campo depois de descartadas as escolhas que o filtro não oferece mais.
 *
 * Opção DESCONHECIDA fica: não há como dizer que ela não passa, e apagar o que não se leu é perder dado
 * em silêncio. A origem vazia é a exceção — ali nenhuma opção passa, conhecida ou não.
 */
export const keepOptionsFilterValue = <F extends OptionsFilterField>(
  field: F,
  value: CustomFieldValue | undefined,
  filter: ResolvedOptionsFilter,
  candidateOf: OptionsFilterCandidateOf<F>,
): CustomFieldValue | undefined => {
  const passes = (item: string): boolean => {
    if (filter.blocked) return false;
    const candidate = candidateOf(field, item);
    return candidate === null || matchesOptionsFilter(candidate, filter);
  };
  if (Array.isArray(value)) {
    const kept = value.filter(passes);
    return kept.length === value.length ? value : kept;
  }
  if (typeof value === 'string' && value !== '' && !passes(value)) return null;
  return value;
};

/** Os campos cujo valor o filtro não oferece — a validação do formulário antes de gravar. */
export const findOptionsFilterViolations = <F extends OptionsFilterField>(
  fields: readonly F[],
  values: Record<string, unknown>,
  scope: Record<string, unknown>,
  candidateOf: OptionsFilterCandidateOf<F>,
): F[] => {
  const formKeys = new Set(fields.map((field) => field.key));
  return fields.filter((field) => {
    const filter = formOptionsFilter(field, formKeys, scope);
    if (!filter) return false;
    const value = values[field.key] as CustomFieldValue | undefined;
    return keepOptionsFilterValue(field, value, filter, candidateOf) !== value;
  });
};

/**
 * As escolhas que uma alteração invalida, em CASCATA: limpar o estado invalida a cidade, que pode
 * invalidar o bairro. Devolve só o que mudou, na ordem em que mudou, para o formulário aplicar como
 * se a pessoa tivesse limpado cada campo.
 */
export const optionsFilterCascade = <F extends OptionsFilterField>(
  fields: readonly F[],
  changedKey: string,
  values: Record<string, unknown>,
  scopeOf: (values: Record<string, unknown>) => Record<string, unknown>,
  candidateOf: OptionsFilterCandidateOf<F>,
): { key: string; value: CustomFieldValue }[] => {
  const formKeys = new Set(fields.map((field) => field.key));
  const dependents = fields.filter((field) => optionsFilterSourceKeys(field.optionsFilter).length > 0);
  if (dependents.length === 0) return [];

  const changes: { key: string; value: CustomFieldValue }[] = [];
  let current = values;
  const queue = [changedKey];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const key = queue.shift() as string;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const field of dependents) {
      if (!optionsFilterSourceKeys(field.optionsFilter).includes(key)) continue;
      const filter = formOptionsFilter(field, formKeys, scopeOf(current));
      if (!filter) continue;
      const value = current[field.key] as CustomFieldValue | undefined;
      const kept = keepOptionsFilterValue(field, value, filter, candidateOf);
      if (kept === value) continue;
      const next = kept ?? null;
      current = { ...current, [field.key]: next };
      changes.push({ key: field.key, value: next });
      queue.push(field.key);
    }
  }
  return changes;
};

export type OptionsFilterIssueCode = 'type' | 'shape' | 'lookup-path' | 'reference-path' | 'source' | 'self';

export interface OptionsFilterIssue {
  code: OptionsFilterIssueCode;
  path?: string;
  source?: string;
}

/** O que se sabe ao conferir: os campos da tela dona e os da tela apontada, quando conhecidos. */
export interface OptionsFilterContext {
  /** Ausente quando a tela dona não é conhecida inteira (um patch numa tela de outro). */
  screenFieldKeys?: ReadonlySet<string>;
  /** Ausente quando a tela apontada não é conhecida (a de outra extensão, a do escritório). */
  targetFieldKeys?: ReadonlySet<string>;
}

const isLiteral = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
  || (Array.isArray(value) && value.every((item) => typeof item === 'string'));

const isPredicateShape = (predicate: unknown): predicate is OptionsFilterPredicate => {
  if (typeof predicate !== 'object' || predicate === null) return false;
  const { path, op, value } = predicate as Record<string, unknown>;
  if (typeof path !== 'string' || path.trim() === '') return false;
  if (!OPTIONS_FILTER_OPERATORS.includes(op as OptionsFilterOperator)) return false;
  if (typeof value !== 'object' || value === null) return false;
  const source = value as Record<string, unknown>;
  if ('field' in source) return typeof source.field === 'string' && source.field.trim() !== '';
  return 'literal' in source && isLiteral(source.literal);
};

/**
 * A declaração que o formulário NÃO conseguiria aplicar, dita na autoria. Cada uma falharia calada em
 * execução: um caminho que não existe na opção não casa com nada e esvazia a lista; uma origem que não
 * existe no formulário desliga o filtro sem aviso.
 *
 * O que não se sabe não é cobrado: a tela apontada de outra extensão, ou a tela dona de um patch, só
 * são conhecidas no escritório.
 */
export const optionsFilterIssues = (
  field: Pick<FieldDefinition, 'key' | 'type' | 'optionsFilter'>,
  context: OptionsFilterContext = {},
): OptionsFilterIssue[] => {
  const spec = field.optionsFilter as unknown;
  if (spec === undefined || spec === null) return [];
  if (field.type !== 'reference' && field.type !== 'select') return [{ code: 'type' }];
  const where = (spec as { where?: unknown }).where;
  if (!Array.isArray(where) || where.length === 0 || !where.every(isPredicateShape)) return [{ code: 'shape' }];

  const issues: OptionsFilterIssue[] = [];
  for (const predicate of where) {
    if (field.type === 'select' && !(LOOKUP_OPTION_FILTER_PATHS as readonly string[]).includes(predicate.path)) {
      issues.push({ code: 'lookup-path', path: predicate.path });
    }
    if (field.type === 'reference' && context.targetFieldKeys && !context.targetFieldKeys.has(topLevelKey(predicate.path))) {
      issues.push({ code: 'reference-path', path: predicate.path });
    }
    if ('field' in predicate.value) {
      const source = topLevelKey(predicate.value.field);
      if (source === field.key) issues.push({ code: 'self', source });
      else if (context.screenFieldKeys && !context.screenFieldKeys.has(source)) issues.push({ code: 'source', source });
    }
  }
  return issues;
};

/**
 * O filtro que o PORTAL pode aplicar a um campo do formulário do convidado — ou nada.
 *
 * O formulário do portal não navega referência (não tem o registro apontado, só a projeção), e o
 * convidado só lê da opção o que a tela apontada expõe. Por isso o filtro só segue quando cada origem é
 * um campo de topo DESTE formulário e, numa referência, cada caminho é um campo exposto da tela apontada.
 * Fora disso ele não vai, e o convidado vê a lista inteira, como antes: mandar um filtro que o portal não
 * consegue responder esvaziaria a escolha, e responder lendo o que não está exposto seria vazar.
 */
export const portalOptionsFilter = (
  field: { key: string; type?: string; optionsFilter?: unknown },
  context: { formKeys: ReadonlySet<string>; targetExposedKeys?: ReadonlySet<string> },
): OptionsFilterSpec | undefined => {
  if (field.type !== 'reference' && field.type !== 'select') return undefined;
  const candidate = { key: field.key, type: field.type, optionsFilter: field.optionsFilter } as Pick<FieldDefinition, 'key' | 'type' | 'optionsFilter'>;
  if (candidate.optionsFilter === undefined || candidate.optionsFilter === null) return undefined;
  if (field.type === 'reference' && !context.targetExposedKeys) return undefined;
  if (optionsFilterIssues(candidate, { targetFieldKeys: context.targetExposedKeys }).length > 0) return undefined;
  const spec = candidate.optionsFilter as OptionsFilterSpec;
  const answerable = spec.where.every((predicate) => {
    if (field.type === 'reference' && /[.[]/.test(predicate.path)) return false;
    if (!('field' in predicate.value)) return true;
    const source = predicate.value.field;
    return !/[.[]/.test(source) && context.formKeys.has(source);
  });
  return answerable ? { where: spec.where.map((predicate) => ({ ...predicate, value: { ...predicate.value } })) } : undefined;
};
