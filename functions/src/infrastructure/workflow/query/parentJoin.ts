import type { IWorkflowQueryRepository, WorkflowEqualityFilter, WorkflowQueryRow } from '../../../domain/repositories/IWorkflowQueryRepository';
import type { FkHop, PathResolution } from '../../../domain/schema/pathResolver';
import type { QueryPredicate } from '../../../domain/schema/querySpec';
import { rootChunks } from './readerScope';

/**
 * Quantos pais a junção aceita: 20 lotes do `in`. Acima disso o filtro do pai não é seletivo, e ler os
 * filhos lote a lote custaria mais consultas que a varredura de sempre — que volta a valer, com a mesma
 * resposta.
 */
export const PARENT_JOIN_MAX_PARENTS = 600;

export interface JoinablePredicate extends QueryPredicate {
  resolvedValue: unknown;
}

export interface ParentJoin {
  hop: FkHop;
  /** Os predicados que passam pelo pai, na ordem do `where`. */
  predicates: JoinablePredicate[];
  /** O caminho de cada um DENTRO do pai (`company` para `order.company`), na mesma ordem. */
  parentPaths: string[];
}

const JOIN_OPS = new Set(['eq', 'in', 'lt', 'lte', 'gt', 'gte']);

/**
 * O predicado é FALSO quando o filho não tem pai — sem referência, com o pai excluído ou com um pai que o
 * leitor não vê. Só ele pode escolher os filhos pelos ids dos pais: a junção nunca lê o filho órfão, e um
 * `neq`, um `exists` negado ou uma igualdade a vazio seriam verdadeiros justamente nele. Em memória o pai
 * ausente chega como `undefined`, e só um valor esperado `undefined` (solto ou numa lista) o iguala.
 */
const falseWithoutParent = (predicate: JoinablePredicate): boolean => {
  if (!JOIN_OPS.has(predicate.op)) return false;
  const value = predicate.resolvedValue;
  if (value === undefined || value === null) return false;
  if (!Array.isArray(value)) return true;
  return value.length > 0 && value.every((item) => item !== undefined && item !== null);
};

/**
 * Os predicados que atravessam UMA referência simples para um campo do registro apontado — `order.company`,
 * `order.date` —, agrupados pela primeira dessas referências. É a pergunta "das linhas, as do pedido tal",
 * que a varredura respondia só em memória, sobre os primeiros documentos da coleção inteira (#128).
 *
 * Ficam fora a referência de vários (o filho pertence a vários pais, e o `in` seria de pertinência numa
 * lista), o campo derivado (não existe no documento) e o caminho dentro de uma lista.
 */
export const parentJoinOf = (
  predicates: readonly JoinablePredicate[],
  resolutionOf: (predicate: JoinablePredicate) => PathResolution,
  isDerivedPath: (path: string) => boolean,
): ParentJoin | null => {
  let join: ParentJoin | null = null;
  for (const predicate of predicates) {
    const resolution = resolutionOf(predicate);
    const hop = resolution.hops[0];
    if (!resolution.valid || !hop || hop.multi || hop.atPath.includes('[') || isDerivedPath(predicate.path)) continue;
    const prefix = `${hop.materializeAt}.`;
    const path = predicate.path.trim();
    if (!path.startsWith(prefix) || path.length === prefix.length || !falseWithoutParent(predicate)) continue;
    if (join === null) join = { hop, predicates: [], parentPaths: [] };
    if (join.hop.atPath !== hop.atPath) continue;
    join.predicates.push(predicate);
    join.parentPaths.push(path.slice(prefix.length));
  }
  return join;
};

export interface ChildScan {
  rows: WorkflowQueryRow[];
  /** Nenhum lote bateu no teto. */
  complete: boolean;
}

/**
 * Os filhos dos pais escolhidos: `atPath in [ids]`, um lote de 30 por consulta, junto das igualdades do
 * próprio filho — a mesma combinação `in` + `==` que a #86 mediu sem índice composto.
 *
 * Um lote por vez, cada um pedindo só o que ainda cabe no teto (mais um, para saber se ele cortou): lotes
 * em paralelo leriam até 20 vezes o teto para jogar fora quase tudo.
 */
export const readChildrenOfParents = async (
  queryRepository: IWorkflowQueryRepository,
  tenantId: string,
  collection: string,
  childFilters: readonly WorkflowEqualityFilter[],
  atPath: string,
  parentIds: readonly string[],
  maxScan: number,
): Promise<ChildScan> => {
  const rows: WorkflowQueryRow[] = [];
  for (const chunk of rootChunks(parentIds)) {
    const room = maxScan - rows.length;
    const page = await queryRepository.queryByEquality(
      tenantId,
      collection,
      [...childFilters, { path: atPath, value: chunk, op: 'in' }],
      room + 1,
    );
    rows.push(...page.slice(0, room));
    if (page.length > room) return { rows, complete: false };
  }
  return { rows, complete: true };
};

const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** O começo, em UTC, do dia que o texto nomeia — o mesmo intervalo do comparador em memória (`dayRange`). */
const dayStartOf = (value: string): number | null => {
  const match = DAY_ONLY.exec(value.trim());
  if (!match) return null;
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(start) ? null : start;
};

/**
 * O limite do banco para um predicado de faixa sobre um campo de DATA, ou `null` quando ele fica em memória.
 *
 * O dia é um intervalo semiaberto em UTC, como na memória (a data é gravada ao meio-dia UTC): `lte` é "até o
 * fim do dia", `gt` é "depois do dia". Um instante (`Date`) é comparado como instante. Qualquer outro valor
 * — texto com hora, número — fica em memória, onde a comparação tolerante o entende.
 */
const rangeBoundOf = (predicate: JoinablePredicate, path: string): WorkflowEqualityFilter | null => {
  const value = predicate.resolvedValue;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const op = ({ gte: '>=', gt: '>', lt: '<', lte: '<=' } as const)[predicate.op as 'gte' | 'gt' | 'lt' | 'lte'];
    return op ? { path, value, op } : null;
  }
  if (typeof value !== 'string') return null;
  const start = dayStartOf(value);
  if (start === null) return null;
  switch (predicate.op) {
    case 'gte': return { path, value: new Date(start), op: '>=' };
    case 'gt': return { path, value: new Date(start + DAY_MS), op: '>=' };
    case 'lt': return { path, value: new Date(start), op: '<' };
    case 'lte': return { path, value: new Date(start + DAY_MS), op: '<' };
    default: return null;
  }
};

export interface RangePushdown {
  filters: WorkflowEqualityFilter[];
  predicates: JoinablePredicate[];
}

/**
 * A faixa de datas que desce ao banco: os predicados `gte`/`gt`/`lt`/`lte` sobre UM campo de data gravado
 * no próprio documento — o primeiro que aparecer; os de outro campo ficam em memória.
 *
 * Só quem chama sabe se ela pode descer: SOZINHA, servida pelo índice de campo único do campo. Ao lado de
 * uma igualdade pediria um índice composto que uma coleção nascida em tempo de execução não tem, e o
 * relatório inteiro falharia no lugar de uma varredura mais cara.
 */
export const rangePushdownOf = (
  predicates: readonly JoinablePredicate[],
  resolutionOf: (predicate: JoinablePredicate) => PathResolution,
  isDerivedPath: (path: string) => boolean,
): RangePushdown | null => {
  let field: string | null = null;
  const filters: WorkflowEqualityFilter[] = [];
  const pushed: JoinablePredicate[] = [];
  for (const predicate of predicates) {
    const resolution = resolutionOf(predicate);
    const path = predicate.path.trim();
    const isStoredDate = resolution.valid
      && resolution.hops.length === 0
      && resolution.node.kind === 'scalar'
      && resolution.node.type === 'date'
      && resolution.node.list !== true
      && !path.includes('[')
      && !isDerivedPath(path);
    if (!isStoredDate || (field !== null && field !== path)) continue;
    const bound = rangeBoundOf(predicate, path);
    if (bound === null) continue;
    field = path;
    filters.push(bound);
    pushed.push(predicate);
  }
  return filters.length > 0 ? { filters, predicates: pushed } : null;
};
