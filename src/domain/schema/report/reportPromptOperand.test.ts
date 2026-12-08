import { describe, it, expect } from 'vitest';
import { measurePromptIssues, resolveMeasurePromptOperands } from './reportPromptOperand';
import { deriveReportRequires, reportCapabilitySeverity } from './reportCapabilities';
import { validateReportSpecShape } from './validateReportSpec';
import type { ReportMeasurePredicate, ReportPrompt, ReportSpec } from './reportSpec';

const comMedida = (filter: ReportMeasurePredicate[], prompts: ReportPrompt[]): ReportSpec => ({
  v: 1,
  dataset: {
    table: 'moves',
    dimensions: [{ key: 'product', path: 'product' }],
    measures: [{ key: 'opening', op: 'sum', path: 'in', filter }],
  },
  shape: { kind: 'summary', groupBy: [{ dimension: 'product' }], values: ['opening'] },
  presentation: { prompts },
});

const mes: ReportPrompt = { key: 'month', path: 'month', op: 'lte', required: true };
const periodo: ReportPrompt = { key: 'period', path: 'date', op: 'gte', control: 'period', required: true };
const antes = (key: string, bound?: 'from' | 'until'): ReportMeasurePredicate =>
  ({ path: 'month', op: 'lt', value: { kind: 'Prompt', key, ...(bound ? { bound } : {}) } });

describe('a medida que compara com a resposta de um filtro (#126)', () => {
  describe('a forma', () => {
    it('aceita o filtro obrigatório, e o período com o limite dito', () => {
      expect(measurePromptIssues(comMedida([antes('month')], [mes]))).toEqual([]);
      expect(measurePromptIssues(comMedida([antes('period', 'from')], [periodo]))).toEqual([]);
    });

    it('recusa o filtro que o relatório não pergunta', () => {
      expect(measurePromptIssues(comMedida([antes('year')], [mes])).map((issue) => issue.error))
        .toEqual(['@core.reports/measure.filter.prompt.unknown']);
    });

    it('recusa o filtro que não é obrigatório — sem resposta, não há com o que comparar', () => {
      const issues = measurePromptIssues(comMedida([antes('month')], [{ ...mes, required: false }]));
      expect(issues).toEqual([{
        field: 'dataset.measures[0].filter[0].value',
        error: '@core.reports/measure.filter.prompt.not-required',
        errorParams: { measure: 'opening', prompt: 'month' },
      }]);
    });

    it('o período exige o limite, e o filtro comum não o aceita', () => {
      expect(measurePromptIssues(comMedida([antes('period')], [periodo])).map((issue) => issue.error))
        .toEqual(['@core.reports/measure.filter.prompt.bound']);
      expect(measurePromptIssues(comMedida([antes('month', 'from')], [mes])).map((issue) => issue.error))
        .toEqual(['@core.reports/measure.filter.prompt.bound']);
    });

    it('o início aberto fora de um período só avisa: a leitura é a mesma sem ele', () => {
      const issues = measurePromptIssues(comMedida([], [{ ...mes, openStart: true }]));
      expect(issues).toEqual([expect.objectContaining({
        error: '@core.reports/prompt.open-start.not-period', severity: 'warning',
      })]);
    });

    it('é cobrada pela validação de forma — a mesma que o pacote passa', () => {
      const errors = validateReportSpecShape(comMedida([antes('year')], [mes])).map((issue) => issue.error);
      expect(errors).toContain('@core.reports/measure.filter.prompt.unknown');
    });
  });

  describe('as capacidades', () => {
    it('o operando e o início aberto pedem tokens que RECUSAM num kernel que não os conhece', () => {
      const requires = deriveReportRequires(comMedida([antes('period', 'from')], [{ ...periodo, openStart: true }]));
      expect(requires).toEqual(expect.arrayContaining(['measure.filter.prompt', 'dataset.prompt.open-start']));
      expect(reportCapabilitySeverity('measure.filter.prompt')).toBe('error');
      expect(reportCapabilitySeverity('dataset.prompt.open-start')).toBe('error');
    });

    it('o filtro fixo de medida continua pedindo só `measure.filter`', () => {
      const requires = deriveReportRequires(comMedida(
        [{ path: 'month', op: 'eq', value: { kind: 'Literal', value: '2026-03' } }],
        [],
      ));
      expect(requires).toContain('measure.filter');
      expect(requires).not.toContain('measure.filter.prompt');
    });
  });

  describe('a troca pela resposta', () => {
    const today = '2026-05-05';

    it('vira `Literal` com a resposta efetiva, e o predicado fixo passa intacto', () => {
      const fixo: ReportMeasurePredicate = { path: 'kind', op: 'eq', value: { kind: 'Literal', value: 'in' } };
      const outcome = resolveMeasurePromptOperands([antes('month'), fixo], [mes], () => '2026-04', today);
      expect(outcome).toEqual({
        ok: true,
        predicates: [{ path: 'month', op: 'lt', value: { kind: 'Literal', value: '2026-04' } }, fixo],
      });
    });

    it('a lista de um do seletor de registro vale como o valor, e o `in` da medida recebe sempre uma lista', () => {
      const igual: ReportMeasurePredicate = { path: 'product', op: 'eq', value: { kind: 'Prompt', key: 'product' } };
      const entre: ReportMeasurePredicate = { path: 'product', op: 'in', value: { kind: 'Prompt', key: 'product' } };
      const produto: ReportPrompt = { key: 'product', path: 'product', op: 'in', required: true };

      expect(resolveMeasurePromptOperands([igual], [produto], () => ['p1'], today))
        .toMatchObject({ ok: true, predicates: [{ value: { kind: 'Literal', value: 'p1' } }] });
      expect(resolveMeasurePromptOperands([entre], [produto], () => 'p1', today))
        .toMatchObject({ ok: true, predicates: [{ value: { kind: 'Literal', value: ['p1'] } }] });
    });

    it('o período dá o primeiro dia ou o dia SEGUINTE ao último, contados de hoje', () => {
      const ate: ReportMeasurePredicate = { path: 'date', op: 'lt', value: { kind: 'Prompt', key: 'period', bound: 'until' } };
      const outcome = resolveMeasurePromptOperands([antes('period', 'from'), ate], [periodo], () => 'this-month', today);
      expect(outcome).toMatchObject({
        ok: true,
        predicates: [{ value: { value: '2026-05-01' } }, { value: { value: '2026-06-01' } }],
      });
    });

    it('sem resposta — ou com um período ilegível — recusa pelo filtro, e nunca soma sem ele', () => {
      expect(resolveMeasurePromptOperands([antes('month')], [mes], () => '', today)).toEqual({ ok: false, key: 'month' });
      expect(resolveMeasurePromptOperands([antes('month')], [mes], () => [], today)).toEqual({ ok: false, key: 'month' });
      expect(resolveMeasurePromptOperands([antes('period', 'from')], [periodo], () => 'someday', today))
        .toEqual({ ok: false, key: 'period' });
    });
  });
});
