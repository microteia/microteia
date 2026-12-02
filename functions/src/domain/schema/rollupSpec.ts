// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/rollupSpec.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/rollupSpec.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { FieldDefinition } from '../entities/entitySchemas';
import { planAggregateBackfill } from './aggregateBackfill';
import { addDecimal } from './decimalPrecision';
import { isInheritedVisibility, readMemberVisibility, VISIBILITY_ROOT_FIELD } from './memberVisibility';
import type { AggregateBackfillPlan, AggregateBackfillState } from './aggregateBackfill';

/**
 * O TOTAL POR GRUPO mantido pelo kernel (`ScreenDefinition.rollups`, #62): a soma e a contagem dos
 * registros de uma coleção, agrupados por campos dela, gravadas num documento por grupo e lidas sem
 * varrer os registros.
 *
 * Existe porque todo caminho que soma tinha um teto — 500 filhos no `aggregation`, 300 na consulta,
 * 2.000 na varredura do relatório — e acima dele o número por grupo saía parcial. Um balancete, um
 * estoque por produto e um saldo por conta só servem exatos. A saída de cada extensão era manter o
 * total por automação (`.saved` somando no documento do saldo), e cada uma errava de um jeito: entrega
 * dupla somava duas vezes, gravação concorrente perdia uma parcela, o registro que mudava de mês não
 * saía do mês antigo.
 *
 * O kernel mantém o grupo num RAZÃO (`functions/src/domain/services/rollupLedger.ts`): cada registro guarda
 * quanto contribui e para qual grupo, e a cada gravação uma transação parte do registro como está agora,
 * desconta a contribuição antiga e soma a nova. Partir do registro, e não do evento, é o que torna a
 * entrega dupla, a gravação concorrente e a fora de ordem inofensivas. As restrições da declaração:
 *
 * - **agrupa só por campo GRAVADO, por igualdade.** O mês de uma data é um campo `compute` do autor
 *   (`YYYY-MM`), não uma granularidade: o grupo é um valor, e um valor calculado na leitura não existe na
 *   gravação que o razão acompanha;
 * - **mede só `count` e `sum`.** Mínimo e máximo não se mantêm por desconto — excluído o mínimo, o novo
 *   só sairia relendo o grupo inteiro. E a média fica de fora porque o grupo é LIDO de novo por um
 *   relatório que junta grupos: média de médias não é a média. Quem a quer divide a soma pela contagem,
 *   numa medida calculada do relatório — que vale em qualquer nível de agrupamento;
 * - **filtra só por igualdade** (`where`), o mesmo idioma das chaves do grupo.
 */

/** O primeiro kernel que mantém os rollups. Um anterior descartaria a declaração sem aviso. */
export const ROLLUPS_SINCE_KERNEL = '2.157.0';

/** Os grupos — um documento por (coleção, rollup, assinatura, valores do grupo). Só o servidor lê e grava. */
export const RECORD_ROLLUPS_COLLECTION = 'record_rollups';

/**
 * O razão: quanto cada registro contribui para o grupo dele, um documento por (rollup, registro). É o que
 * faz a transação saber o que descontar quando o registro muda. Só o servidor lê e grava.
 */
export const ROLLUP_CONTRIBUTIONS_COLLECTION = 'rollup_contributions';

/** O preenchimento sobre os registros que já existiam — um documento por coleção, como `aggregate_backfills`. */
export const ROLLUP_BACKFILL_COLLECTION = 'rollup_backfills';

/**
 * O teto vale para a TELA, somados os rollups do dono, os do escritório e os que outras extensões
 * acrescentam por complemento (#104). A instalação confere a soma (`rollupCollisionIssues`), porque o pacote
 * sozinho não sabe o que mais o escritório instalou.
 *
 * O custo que ele limita: cada rollup que uma gravação de registro afeta é UMA transação do razão (lê o
 * registro, a contribuição e até dois grupos; grava a contribuição e até dois grupos). Elas correm em
 * paralelo, então o tempo de uma gravação não cresce com o número de rollups — mas as leituras e gravações
 * cobradas crescem, e o grupo mais disputado de cada rollup faz fila sozinho. Medido em dev com a rajada
 * da #62 (300 registros no mesmo grupo de todos os rollups): ver o `ARCHITECTURE.md`.
 *
 * Era 5 até o kernel `ROLLUP_WIDER_LIMIT_SINCE_KERNEL`, quando o razão ainda corria em série.
 */
export const ROLLUP_MAX_PER_SCREEN = 10;

/** O teto dos kernels anteriores a `ROLLUP_WIDER_LIMIT_SINCE_KERNEL`, que descartam o que passa dele. */
export const ROLLUP_LEGACY_MAX_PER_SCREEN = 5;

/** O primeiro kernel que mantém mais de `ROLLUP_LEGACY_MAX_PER_SCREEN` rollups numa tela. */
export const ROLLUP_WIDER_LIMIT_SINCE_KERNEL = '2.159.0';

/**
 * O primeiro kernel que aplica os rollups de um COMPLEMENTO de tela (`screenPatches[].rollups`, #104). Um
 * anterior descartaria a declaração, e o relatório que a extensão traz sobre ele não teria o que ler.
 */
export const PATCHED_ROLLUPS_SINCE_KERNEL = '2.159.0';

/**
 * A chave escondida da raiz no documento do grupo (`keys.visibilityRoot`). É o carimbo do registro, e não
 * um campo da tela, porque é o único valor que as regras GARANTEM igual à raiz que o governa: um campo de
 * referência à empresa pode apontar outra (#71), e o grupo dele somaria registros de duas carteiras.
 */
export const ROLLUP_ROOT_KEY = VISIBILITY_ROOT_FIELD;
export const ROLLUP_MAX_GROUP_FIELDS = 4;
export const ROLLUP_MAX_MEASURES = 6;
export const ROLLUP_MAX_CONDITIONS = 4;

export const ROLLUP_MEASURE_OPS = ['count', 'sum'] as const;
export type RollupMeasureOp = typeof ROLLUP_MEASURE_OPS[number];

/**
 * Tipos que agrupam: valor único, gravado como texto, número ou booleano, comparável por igualdade.
 * `textarea` e `markdown` ficam de fora porque um grupo por parágrafo não é grupo; `file` grava um
 * objeto; e todo campo `multi` grava uma lista, que a igualdade não alcança.
 */
export const ROLLUP_GROUP_FIELD_TYPES: readonly string[] = [
  'text', 'masked', 'number', 'currency', 'date', 'time', 'checkbox', 'select', 'reference',
];

/** O que se soma: o que o kernel grava como NÚMERO. */
export const ROLLUP_NUMERIC_FIELD_TYPES: readonly string[] = ['number', 'currency'];

export interface RollupMeasure {
  /** A chave da medida no grupo e no relatório que o lê. */
  key: string;
  op: RollupMeasureOp;
  /** O campo somado. Ausente em `count`, que conta os registros do grupo. */
  field?: string;
  /** Referência `@ns/chave` numa extensão; ausente, o relatório usa o rótulo do campo somado. */
  label?: string;
}

/** Só os registros cujo campo é IGUAL ao valor entram no rollup. */
export interface RollupCondition {
  field: string;
  equals: string | number | boolean;
}

export interface RollupSpec {
  /** Identidade do rollup dentro da tela — é por ela que um relatório o lê (`<coleção>#<nome>`). */
  name: string;
  /** Referência `@ns/chave` numa extensão; o que o escritório digitou passa intacto. */
  label?: string;
  /** As chaves do grupo, na ordem. Um registro com qualquer uma delas vazia fica FORA do rollup. */
  groupBy: string[];
  measures: RollupMeasure[];
  where?: RollupCondition[];
  /**
   * A extensão que acrescentou o rollup à tela de OUTRA por complemento (`screenPatches`, #104) — carimbada
   * pela instalação, nunca escrita pelo autor. Ausente, o rollup é da tela: do dono dela ou do escritório.
   *
   * A posse fica no rollup, como no campo de complemento, porque a tela não é de quem o acrescentou: é isso
   * que faz a atualização do dono preservá-lo e a desinstalação do complemento levar só ele embora.
   */
  ownerPluginId?: string;
  /**
   * O grupo é separado também pela RAIZ do registro (#103) — derivado pela leitura (`readRollups`) da tela que
   * herda a visibilidade, nunca declarado. É o que faz cada grupo pertencer a uma carteira só: o leitor que vê
   * as raízes A e B recebe os grupos delas, inteiros, e nenhum número que tenha somado um registro de C.
   *
   * O registro ainda sem carimbo cai no grupo de raiz `null`, que só quem supervisiona lê — a mesma regra do
   * registro. Fica fora da soma de ninguém.
   */
  byRoot?: true;
}

/** O que a validação precisa saber de um campo da tela. */
export interface RollupFieldInfo {
  key: string;
  type: string;
  multi?: boolean | null;
  /** Campo `derive`: existe só na leitura, e o banco não o conta. */
  derived?: boolean;
}

export const rollupFieldInfoOf = (
  field: Pick<FieldDefinition, 'key' | 'type' | 'multi' | 'logic'>,
): RollupFieldInfo => ({
  key: field.key,
  type: field.type,
  multi: field.multi ?? null,
  derived: typeof field.logic?.derive === 'string' && field.logic.derive.trim() !== '',
});

// ─── Validação ────────────────────────────────────────────────────────────────

/** As frases de cada problema — literais, para que `verify-messages` confira que existem. */
const ISSUE_KEYS = {
  'not-list': '@core.records/rollup.issue.not-list',
  'too-many': '@core.records/rollup.issue.too-many',
  shape: '@core.records/rollup.issue.shape',
  name: '@core.records/rollup.issue.name',
  'name-duplicate': '@core.records/rollup.issue.name-duplicate',
  label: '@core.records/rollup.issue.label',
  'group-empty': '@core.records/rollup.issue.group-empty',
  'group-too-many': '@core.records/rollup.issue.group-too-many',
  'group-duplicate': '@core.records/rollup.issue.group-duplicate',
  'measure-empty': '@core.records/rollup.issue.measure-empty',
  'measure-too-many': '@core.records/rollup.issue.measure-too-many',
  'measure-key': '@core.records/rollup.issue.measure-key',
  'measure-duplicate': '@core.records/rollup.issue.measure-duplicate',
  'measure-op': '@core.records/rollup.issue.measure-op',
  'measure-field-missing': '@core.records/rollup.issue.measure-field-missing',
  'measure-count-field': '@core.records/rollup.issue.measure-count-field',
  'measure-field-type': '@core.records/rollup.issue.measure-field-type',
  'where-too-many': '@core.records/rollup.issue.where-too-many',
  'where-shape': '@core.records/rollup.issue.where-shape',
  'field-unknown': '@core.records/rollup.issue.field-unknown',
  'field-derived': '@core.records/rollup.issue.field-derived',
  'field-type': '@core.records/rollup.issue.field-type',
} as const;

export type RollupIssueCode = keyof typeof ISSUE_KEYS;

/** Um problema da declaração, já como frase do catálogo; `code` é para quem escreve a própria frase. */
export interface RollupIssue {
  code: RollupIssueCode;
  message: string;
  messageParams: Record<string, string>;
}

const issue = (code: RollupIssueCode, where: string, params: Record<string, string> = {}): RollupIssue => ({
  code,
  message: ISSUE_KEYS[code],
  messageParams: { where, ...params },
});

const NAME_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
/** A chave da medida vira chave de mapa no documento do grupo e chave de medida no relatório. */
const MEASURE_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fieldKeyOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * O campo serve ao papel pedido? `group` (e a condição) exige tipo de valor único comparável por
 * igualdade; `measure`, número gravado. Campo derivado nunca serve: não existe no documento.
 */
const fieldIssue = (
  key: string,
  fields: ReadonlyMap<string, RollupFieldInfo>,
  role: 'group' | 'measure',
  where: string,
  options: RollupIssueOptions,
): RollupIssue | null => {
  const field = fields.get(key);
  if (!field) return options.unknownFieldsPass && key !== '' ? null : issue('field-unknown', where, { field: key });
  if (field.derived) return issue('field-derived', where, { field: key });
  const allowed = role === 'measure' ? ROLLUP_NUMERIC_FIELD_TYPES : ROLLUP_GROUP_FIELD_TYPES;
  if (!allowed.includes(field.type) || field.multi === true) {
    return role === 'measure'
      ? issue('measure-field-type', where, { field: key, allowed: allowed.join(', ') })
      : issue('field-type', where, { field: key, allowed: allowed.join(', ') });
  }
  return null;
};

const isConditionValue = (value: unknown): value is RollupCondition['equals'] =>
  (typeof value === 'string' && value !== '')
  || (typeof value === 'number' && Number.isFinite(value))
  || typeof value === 'boolean';

const oneRollupIssues = (
  raw: unknown,
  fields: ReadonlyMap<string, RollupFieldInfo>,
  where: string,
  options: RollupIssueOptions = {},
): RollupIssue[] => {
  if (!isPlainObject(raw)) return [issue('shape', where)];
  const issues: RollupIssue[] = [];

  if (typeof raw.name !== 'string' || !NAME_PATTERN.test(raw.name)) {
    issues.push(issue('name', `${where}.name`, { value: String(raw.name ?? '') }));
  }
  if (raw.label !== undefined && raw.label !== null && typeof raw.label !== 'string') {
    issues.push(issue('label', `${where}.label`));
  }

  const groupBy = raw.groupBy;
  if (!Array.isArray(groupBy) || groupBy.length === 0) {
    issues.push(issue('group-empty', `${where}.groupBy`));
  } else {
    if (groupBy.length > ROLLUP_MAX_GROUP_FIELDS) {
      issues.push(issue('group-too-many', `${where}.groupBy`, { max: String(ROLLUP_MAX_GROUP_FIELDS) }));
    }
    const seen = new Set<string>();
    groupBy.forEach((entry, index) => {
      const at = `${where}.groupBy[${index}]`;
      const key = fieldKeyOf(entry);
      const problem = fieldIssue(key, fields, 'group', at, options);
      if (problem) issues.push(problem);
      if (seen.has(key)) issues.push(issue('group-duplicate', at, { field: key }));
      seen.add(key);
    });
  }

  const measures = raw.measures;
  if (!Array.isArray(measures) || measures.length === 0) {
    issues.push(issue('measure-empty', `${where}.measures`));
  } else {
    if (measures.length > ROLLUP_MAX_MEASURES) {
      issues.push(issue('measure-too-many', `${where}.measures`, { max: String(ROLLUP_MAX_MEASURES) }));
    }
    const seen = new Set<string>();
    measures.forEach((entry, index) => {
      const at = `${where}.measures[${index}]`;
      if (!isPlainObject(entry)) {
        issues.push(issue('shape', at));
        return;
      }
      const key = typeof entry.key === 'string' ? entry.key : '';
      if (!MEASURE_KEY_PATTERN.test(key)) issues.push(issue('measure-key', `${at}.key`, { value: key }));
      if (seen.has(key)) issues.push(issue('measure-duplicate', `${at}.key`, { value: key }));
      seen.add(key);

      if (entry.label !== undefined && entry.label !== null && typeof entry.label !== 'string') {
        issues.push(issue('label', `${at}.label`));
      }
      const op = entry.op as RollupMeasureOp;
      if (!ROLLUP_MEASURE_OPS.includes(op)) {
        issues.push(issue('measure-op', `${at}.op`, { value: String(entry.op ?? ''), allowed: ROLLUP_MEASURE_OPS.join(', ') }));
        return;
      }
      const field = fieldKeyOf(entry.field);
      if (op === 'count') {
        if (field) issues.push(issue('measure-count-field', `${at}.field`));
        return;
      }
      if (!field) {
        issues.push(issue('measure-field-missing', `${at}.field`, { op }));
        return;
      }
      const problem = fieldIssue(field, fields, 'measure', `${at}.field`, options);
      if (problem) issues.push(problem);
    });
  }

  if (raw.where !== undefined && raw.where !== null) {
    if (!Array.isArray(raw.where)) {
      issues.push(issue('where-shape', `${where}.where`));
    } else {
      if (raw.where.length > ROLLUP_MAX_CONDITIONS) {
        issues.push(issue('where-too-many', `${where}.where`, { max: String(ROLLUP_MAX_CONDITIONS) }));
      }
      raw.where.forEach((entry, index) => {
        const at = `${where}.where[${index}]`;
        if (!isPlainObject(entry) || !isConditionValue(entry.equals)) {
          issues.push(issue('where-shape', at));
          return;
        }
        const problem = fieldIssue(fieldKeyOf(entry.field), fields, 'group', `${at}.field`, options);
        if (problem) issues.push(problem);
      });
    }
  }

  return issues;
};

export interface RollupIssueOptions {
  /**
   * O campo que não está à vista passa sem veredito. É o caso do complemento (#104): ele agrupa também por
   * campos da tela ALVO, que é de outro pacote e não está no dele. O que está à vista continua conferido.
   */
  unknownFieldsPass?: boolean;
  /**
   * Os rollups que OUTROS autores já puseram na mesma tela (#104) — o escritório editando a aba "Totais"
   * ao lado dos de complemento. Não são conferidos aqui (não são de quem edita), mas contam no teto da
   * tela e tomam o nome.
   */
  alongside?: readonly { name: string }[];
}

/**
 * O que está ERRADO na declaração, para quem ainda pode corrigir: o `check` do pacote e o Form Design.
 * A leitura (`readRollups`) é tolerante e descarta o rollup inválido inteiro — um rollup pela metade
 * daria outro número com o mesmo nome.
 */
export const rollupIssues = (
  raw: unknown,
  fields: readonly RollupFieldInfo[],
  where = 'rollups',
  options: RollupIssueOptions = {},
): RollupIssue[] => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return [issue('not-list', where)];

  const byKey = new Map(fields.map((field) => [field.key, field]));
  const issues: RollupIssue[] = [];
  const alongside = options.alongside ?? [];
  if (raw.length + alongside.length > ROLLUP_MAX_PER_SCREEN) {
    issues.push(issue('too-many', where, { max: String(ROLLUP_MAX_PER_SCREEN) }));
  }

  const names = new Set<string>(alongside.map((rollup) => rollup.name));
  raw.forEach((entry, index) => {
    const at = `${where}[${index}]`;
    issues.push(...oneRollupIssues(entry, byKey, at, options));
    const name = isPlainObject(entry) && typeof entry.name === 'string' ? entry.name : '';
    if (name && names.has(name)) issues.push(issue('name-duplicate', `${at}.name`, { value: name }));
    if (name) names.add(name);
  });
  return issues;
};

const normalizeRollup = (raw: Record<string, unknown>, byRoot: boolean): RollupSpec => {
  const where = Array.isArray(raw.where)
    ? (raw.where as Record<string, unknown>[]).map((entry) => ({
      field: fieldKeyOf(entry.field),
      equals: entry.equals as RollupCondition['equals'],
    }))
    : [];
  return {
    name: raw.name as string,
    ...(typeof raw.label === 'string' && raw.label.trim() !== '' ? { label: raw.label } : {}),
    groupBy: (raw.groupBy as unknown[]).map(fieldKeyOf),
    measures: (raw.measures as Record<string, unknown>[]).map((entry) => ({
      key: entry.key as string,
      op: entry.op as RollupMeasureOp,
      ...(entry.op !== 'count' ? { field: fieldKeyOf(entry.field) } : {}),
      ...(typeof entry.label === 'string' && entry.label.trim() !== '' ? { label: entry.label } : {}),
    })),
    ...(where.length > 0 ? { where } : {}),
    ...(typeof raw.ownerPluginId === 'string' && raw.ownerPluginId !== '' ? { ownerPluginId: raw.ownerPluginId } : {}),
    // Da TELA, não do que veio gravado: um `byRoot` escrito à mão numa tela que não herda separaria por um
    // carimbo que os registros dela não têm.
    ...(byRoot ? { byRoot: true as const } : {}),
  };
};

export interface ReadRollupsOptions {
  /** A tela herda a visibilidade (`isInheritedVisibility`): os grupos se separam por raiz (#103). */
  byRoot?: boolean;
}

/**
 * Os rollups que o motor mantém: os válidos contra os campos que a tela TEM agora, sem repetição de
 * nome e até o teto. Um campo apagado ou de tipo trocado tira o rollup inteiro de cena em vez de
 * derrubar a gravação dos registros — o destino de uma chave inválida em `readListOrder`.
 */
export const readRollups = (
  raw: unknown,
  fields: readonly RollupFieldInfo[],
  options: ReadRollupsOptions = {},
): RollupSpec[] => {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const rollups: RollupSpec[] = [];
  for (const entry of raw) {
    if (rollups.length >= ROLLUP_MAX_PER_SCREEN) break;
    if (oneRollupIssues(entry, byKey, '').length > 0) continue;
    const rollup = normalizeRollup(entry as Record<string, unknown>, options.byRoot === true);
    if (rollups.some((known) => known.name === rollup.name)) continue;
    rollups.push(rollup);
  }
  return rollups;
};

/** O que `readScreenRollups` precisa da tela — a definição gravada ou o retrato que o servidor lê. */
export interface RollupScreenSource {
  rollups?: unknown;
  fields?: ReadonlyArray<Pick<FieldDefinition, 'key' | 'type' | 'multi' | 'logic'>> | null;
  memberVisibility?: unknown;
}

/**
 * Os rollups de uma tela, separados por raiz quando ela herda a visibilidade (#103). É a porta ÚNICA: o
 * servidor que mantém o razão, o front que confere o preenchimento e a autoria que valida o relatório têm de
 * chegar à mesma assinatura — divergindo, o aviso de preenchimento pediria a recontagem para sempre.
 */
export const readScreenRollups = (screen: RollupScreenSource | null | undefined): RollupSpec[] =>
  readRollups(screen?.rollups, (screen?.fields ?? []).map(rollupFieldInfoOf), {
    byRoot: isInheritedVisibility(readMemberVisibility(screen?.memberVisibility)),
  });

/** O que basta para separar os rollups por autor — vale para a declaração e para o retrato de uma tela instalada. */
export interface RollupOwnership {
  ownerPluginId?: string;
}

/**
 * Os rollups que OUTRA extensão acrescentou à tela por complemento (#104), fora os de `exceptOwner`. São os
 * que a declaração da tela — o template do dono, a aba "Totais" do Form Design — não carrega, e que
 * quem a regrava tem de devolver no lugar.
 */
export const patchedRollupsOf = <T extends RollupOwnership>(rollups: readonly T[] | null | undefined, exceptOwner?: string): T[] =>
  (rollups ?? []).filter((rollup) => typeof rollup?.ownerPluginId === 'string'
    && rollup.ownerPluginId !== '' && rollup.ownerPluginId !== exceptOwner);

/** Os rollups da própria tela — do dono dela ou do escritório —, os que a declaração da tela carrega. */
export const screenOwnRollupsOf = <T extends RollupOwnership>(rollups: readonly T[] | null | undefined): T[] =>
  (rollups ?? []).filter((rollup) => !(typeof rollup?.ownerPluginId === 'string' && rollup.ownerPluginId !== ''));

// ─── Identidade ───────────────────────────────────────────────────────────────

/**
 * A identidade do rollup: só o que muda o NÚMERO. O rótulo fica fora — renomeá-lo não pode recontar a
 * coleção inteira. As condições entram ordenadas: a ordem em que foram escritas não muda quem entra.
 *
 * A separação por raiz (#103) entra só quando existe: a tela que passa a herdar reconta uma vez pelo
 * preenchimento de sempre, e a que não herda mantém a assinatura — e os grupos — de antes.
 */
export const rollupSignature = (rollup: RollupSpec): string =>
  JSON.stringify([
    rollup.groupBy,
    rollup.measures.map((measure) => [measure.key, measure.op, measure.field ?? null]),
    [...(rollup.where ?? [])]
      .map((condition) => [condition.field, condition.equals] as const)
      .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)),
    ...(rollup.byRoot ? [ROLLUP_ROOT_KEY] : []),
  ]);

/** Nome → assinatura de cada rollup da tela. */
export const declaredRollupSignatures = (rollups: readonly RollupSpec[]): Record<string, string> =>
  Object.fromEntries(rollups.map((rollup) => [rollup.name, rollupSignature(rollup)]));

// ─── Pertencimento ────────────────────────────────────────────────────────────

/**
 * Os valores das chaves de um grupo, na ordem de `groupBy` — e, no rollup separado por raiz, a raiz por
 * último (`null` no registro ainda sem carimbo).
 */
export type RollupGroupValues = Array<string | number | boolean | null>;

/** A raiz carimbada no registro, ou `null` — o mesmo teste da regra: texto não vazio. */
const rootOf = (data: Record<string, unknown>): string | null => {
  const value = data[ROLLUP_ROOT_KEY];
  return typeof value === 'string' && value !== '' ? value : null;
};

const isGroupValue = (value: unknown): value is string | number | boolean =>
  (typeof value === 'string' && value.trim() !== '')
  || (typeof value === 'number' && Number.isFinite(value))
  || typeof value === 'boolean';

/**
 * O grupo do registro, ou `null` quando ele não entra no rollup: falha numa condição ou tem uma chave
 * vazia. O valor vai CRU, como está no documento — é com ele que a recontagem compara no banco, e a
 * igualdade do Firestore distingue `"5"` de `5`.
 *
 * O registro de chave vazia fica fora, e não num grupo "sem valor": o vazio tem três formas no documento
 * (ausente, `null`, `''`), e um grupo que juntasse as três seria um número que nenhum filtro do relatório
 * sobre a chave reproduz. O preenchimento conta quantos ficaram fora, e a listagem o diz.
 */
export const rollupGroupOf = (rollup: RollupSpec, data: Record<string, unknown>): RollupGroupValues | null => {
  for (const condition of rollup.where ?? []) {
    if (data[condition.field] !== condition.equals) return null;
  }
  const values: RollupGroupValues = [];
  for (const key of rollup.groupBy) {
    const value = data[key];
    if (!isGroupValue(value)) return null;
    values.push(value);
  }
  // A raiz ausente NÃO tira o registro do rollup, como a chave vazia tira: ele soma no grupo sem raiz, e o
  // total de quem supervisiona continua o de todos os registros enquanto o carimbo não chega.
  if (rollup.byRoot) values.push(rootOf(data));
  return values;
};

/** As chaves gravadas no grupo: as declaradas pelo nome e, no rollup separado, a raiz. */
export const rollupGroupKeys = (
  rollup: RollupSpec,
  values: RollupGroupValues,
): Record<string, string | number | boolean | null> => ({
  ...Object.fromEntries(rollup.groupBy.map((key, index) => [key, values[index]])),
  ...(rollup.byRoot ? { [ROLLUP_ROOT_KEY]: values[rollup.groupBy.length] ?? null } : {}),
});

/** A identidade de um grupo dentro do rollup — o que deduplica e o que o id do documento resume. */
export const rollupGroupIdentity = (values: RollupGroupValues): string => JSON.stringify(values);

const sameValue = (left: unknown, right: unknown): boolean =>
  left === right || JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

/**
 * Quais grupos uma gravação obriga a recontar: o de antes e o de depois, quando diferem — o registro
 * que muda de mês sai de um e entra no outro. No mesmo grupo, só quando um campo medido mudou: a
 * contagem não muda, e editar a descrição de um lançamento não pode custar uma recontagem.
 */
export const rollupGroupsToRecount = (
  rollup: RollupSpec,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): RollupGroupValues[] => {
  const previous = before ? rollupGroupOf(rollup, before) : null;
  const next = after ? rollupGroupOf(rollup, after) : null;
  if (previous && next && rollupGroupIdentity(previous) === rollupGroupIdentity(next)) {
    const measured = rollup.measures.flatMap((measure) => (measure.field ? [measure.field] : []));
    const changed = measured.some((field) => !sameValue(before?.[field], after?.[field]));
    return changed ? [next] : [];
  }
  return [previous, next].filter((group): group is RollupGroupValues => group !== null);
};

/** As igualdades que recontam um grupo: as condições do rollup mais uma por chave do grupo. */
export const rollupGroupFilters = (
  rollup: RollupSpec,
  values: RollupGroupValues,
): Array<{ path: string; value: string | number | boolean | null }> => [
  ...(rollup.where ?? []).map((condition) => ({ path: condition.field, value: condition.equals })),
  ...rollup.groupBy.map((key, index) => ({ path: key, value: values[index] })),
  ...(rollup.byRoot ? [{ path: ROLLUP_ROOT_KEY, value: values[rollup.groupBy.length] ?? null }] : []),
];

/** Um grupo como o relatório o lê. */
export interface RollupGroupRead {
  id: string;
  keys: Record<string, unknown>;
  values: Record<string, unknown>;
}

/**
 * Os grupos de um rollup separado por raiz como o relatório os mostra: um por valor das chaves DECLARADAS,
 * somadas as raízes que o leitor recebeu (#103). A separação é do razão, não da declaração — sem juntar, o
 * mesmo mês apareceria uma vez por empresa num relatório que não agrupa por empresa, e quem supervisiona
 * veria o relatório mudar só porque o kernel passou a separar.
 *
 * A raiz sai da linha: ela não é chave da tabela sintética, e o id de uma empresa que o leitor não pediu não
 * tem por que viajar. Os valores ASSENTAM nas casas dos operandos, como no razão.
 */
export const mergeRollupRootGroups = (rollup: RollupSpec, groups: readonly RollupGroupRead[]): RollupGroupRead[] => {
  if (!rollup.byRoot) return [...groups];
  const merged = new Map<string, RollupGroupRead>();
  for (const group of groups) {
    const keys = Object.fromEntries(rollup.groupBy.map((key) => [key, group.keys[key]]));
    const identity = JSON.stringify(rollup.groupBy.map((key) => group.keys[key] ?? null));
    const known = merged.get(identity);
    if (!known) {
      merged.set(identity, { id: group.id, keys, values: { ...group.values } });
      continue;
    }
    for (const [measure, value] of Object.entries(group.values)) {
      const previous = known.values[measure];
      known.values[measure] = addDecimal(
        typeof previous === 'number' ? previous : 0,
        typeof value === 'number' ? value : 0,
      );
    }
  }
  return [...merged.values()];
};

// ─── Preenchimento ────────────────────────────────────────────────────────────

/**
 * O plano dos agregados, com uma diferença: o rollup que SAIU da declaração deixa grupos gravados, e
 * alguém tem de apagá-los. O agregado de campo não tem esse problema — o valor mora no próprio pai. Aqui,
 * o "esquecer" do plano vira uma passada sem nada a recontar, que só faz a limpeza.
 */
export const planRollupBackfill = (
  declared: Record<string, string>,
  state: AggregateBackfillState | null,
  now: number,
): AggregateBackfillPlan => {
  const plan = planAggregateBackfill(declared, state, now);
  if (plan.kind !== 'settle' || !state) return plan;
  const dropped = Object.keys(state.reconciled).some((name) => plan.reconciled[name] === undefined);
  return dropped ? { kind: 'start', pending: {}, reconciled: plan.reconciled } : plan;
};
