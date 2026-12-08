// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportPromptOperand.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportPromptOperand.ts
// é GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import type { QueryPredicate } from '../querySpec';
import { REPORT_PROMPT_BOUNDS, isAggregateMeasure, isReportPromptOperand } from './reportSpec';
import type { ReportMeasurePredicate, ReportPrompt, ReportSpec } from './reportSpec';
import { REPORT_PROMPT_PERIOD_CONTROL, isReportPeriod, reportPeriodRange } from './reportPeriod';

/**
 * O kernel em que um filtro de medida passou a comparar com a resposta de um filtro do leitor, e em que o
 * período pode deixar o início aberto (#126). Antes, o operando chegava ao `resolveMapping` como um tipo
 * desconhecido e virava `undefined`: a medida somava as linhas erradas em silêncio — por isso o token
 * `measure.filter.prompt` RECUSA num kernel anterior.
 */
export const REPORT_MEASURE_PROMPT_SINCE_KERNEL = '2.167.0';

export const promptOpensStart = (prompt: ReportPrompt): boolean =>
  prompt.openStart === true && prompt.control === REPORT_PROMPT_PERIOD_CONTROL;

/** Se alguma medida compara com a resposta de um filtro do leitor. */
export const usesMeasurePromptOperand = (spec: ReportSpec): boolean =>
  (spec.dataset.measures ?? []).some((measure) => isAggregateMeasure(measure)
    && (measure.filter ?? []).some((predicate) => isReportPromptOperand(predicate.value)));

interface PromptOperandIssue {
  field: string;
  error: string;
  errorParams?: Record<string, string>;
  severity?: 'error' | 'warning';
}

/**
 * A forma do operando — dispensa o esquema, e por isso o empacotamento também a cobra.
 *
 * O filtro citado tem de ser OBRIGATÓRIO: sem resposta, "antes do período" não tem com o que comparar, e
 * deixar a medida sem filtro somaria tudo sob o rótulo do saldo anterior.
 */
export const measurePromptIssues = (spec: ReportSpec): PromptOperandIssue[] => {
  const issues: PromptOperandIssue[] = [];
  const prompts = new Map((spec.presentation?.prompts ?? []).map((prompt) => [prompt.key, prompt]));

  (spec.dataset.measures ?? []).forEach((measure, index) => {
    if (!isAggregateMeasure(measure)) return;
    (measure.filter ?? []).forEach((predicate, at) => {
      const operand = predicate.value;
      if (!isReportPromptOperand(operand)) return;
      const field = `dataset.measures[${index}].filter[${at}].value`;
      const params = { measure: measure.key, prompt: String(operand.key) };
      const prompt = prompts.get(operand.key);
      if (!prompt) {
        issues.push({ field, error: '@core.reports/measure.filter.prompt.unknown', errorParams: params });
        return;
      }
      if (prompt.required !== true) {
        issues.push({ field, error: '@core.reports/measure.filter.prompt.not-required', errorParams: params });
      }
      const isPeriod = prompt.control === REPORT_PROMPT_PERIOD_CONTROL;
      const bound = operand.bound;
      const boundIsValid = isPeriod
        ? bound !== undefined && REPORT_PROMPT_BOUNDS.includes(bound)
        : bound === undefined;
      if (!boundIsValid) {
        issues.push({ field, error: '@core.reports/measure.filter.prompt.bound', errorParams: params });
      }
    });
  });

  // AVISO: fora de um período, a leitura já é a comparação que o `op` declara, e nada muda sem ele.
  (spec.presentation?.prompts ?? []).forEach((prompt, index) => {
    if (prompt.openStart !== true || prompt.control === REPORT_PROMPT_PERIOD_CONTROL) return;
    issues.push({
      field: `presentation.prompts[${index}].openStart`,
      error: '@core.reports/prompt.open-start.not-period',
      errorParams: { key: prompt.key },
      severity: 'warning',
    });
  });

  return issues;
};

/**
 * A resposta na forma que o operador da MEDIDA espera — e não o do filtro: o seletor de registro responde
 * com uma lista, e a medida que pergunta `eq` quer o valor de uma lista de um.
 */
const operandFor = (predicate: ReportMeasurePredicate, answer: unknown): unknown => {
  if (predicate.op === 'in') return Array.isArray(answer) ? answer : [answer];
  return Array.isArray(answer) && answer.length === 1 ? answer[0] : answer;
};

const isUnanswered = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * Os predicados da medida com cada operando trocado pela resposta efetiva, como `Literal` — o mesmo caminho
 * do filtro do leitor, para que não exista um segundo jeito de um valor chegar a uma comparação.
 *
 * `answerOf` devolve a resposta EFETIVA (a do leitor, a do container ou o `default`). Sem ela, recusa pelo
 * filtro: a validação já exige que ele seja obrigatório, e o servidor já recusou o obrigatório sem resposta
 * antes daqui — chegar sem valor é defeito, e somar sem o filtro seria o número errado.
 */
export const resolveMeasurePromptOperands = (
  predicates: ReadonlyArray<ReportMeasurePredicate>,
  prompts: ReadonlyArray<ReportPrompt>,
  answerOf: (prompt: ReportPrompt) => unknown,
  today: string,
): { ok: true; predicates: QueryPredicate[] } | { ok: false; key: string } => {
  const resolved: QueryPredicate[] = [];
  for (const predicate of predicates) {
    const operand = predicate.value;
    if (!isReportPromptOperand(operand)) {
      resolved.push({ path: predicate.path, op: predicate.op, ...(operand ? { value: operand } : {}) });
      continue;
    }
    const prompt = prompts.find((one) => one.key === operand.key);
    const answer = prompt ? answerOf(prompt) : undefined;
    if (!prompt || isUnanswered(answer)) return { ok: false, key: operand.key };

    let value: unknown;
    if (prompt.control === REPORT_PROMPT_PERIOD_CONTROL) {
      const range = isReportPeriod(answer) ? reportPeriodRange(answer, today) : null;
      if (!range || (operand.bound !== 'from' && operand.bound !== 'until')) return { ok: false, key: operand.key };
      value = range[operand.bound];
    } else {
      value = operandFor(predicate, answer);
    }
    resolved.push({ path: predicate.path, op: predicate.op, value: { kind: 'Literal', value } });
  }
  return { ok: true, predicates: resolved };
};
