import { describe, it, expect } from 'vitest';
import {
  isWidgetSpec, resolveWidgetAnswers, widgetChildren, widgetDataFeatures, widgetFeatureSinceKernel, widgetFilterAnswer,
  widgetFilterAnsweredByContainer,
  WIDGET_DATA_SINCE_KERNEL, WIDGET_FILTER_CHOICE_SINCE_KERNEL, WIDGET_FILTER_CONTAINER_SINCE_KERNEL, WIDGET_NODE_TYPES,
} from './widgetSpec';
import type { WidgetSpec } from './widgetSpec';

describe('isWidgetSpec', () => {
  it.each([
    { type: 'heading', text: 'x' },
    { type: 'stack', children: [] },
    { type: 'divider' },
  ])('aceita nó com type conhecido: %o', (node) => {
    expect(isWidgetSpec(node)).toBe(true);
  });

  it.each([
    null,
    undefined,
    'texto',
    42,
    [],
    {},
    { type: 'desconhecido' },
    { type: 'script', content: 'alert(1)' },
  ])('rejeita valor inválido: %o', (value) => {
    expect(isWidgetSpec(value)).toBe(false);
  });
});

describe('widgetChildren', () => {
  it('devolve os filhos de um stack', () => {
    const spec: WidgetSpec = { type: 'stack', children: [{ type: 'divider' }] };
    expect(widgetChildren(spec)).toHaveLength(1);
  });

  it('devolve os filhos de um grid', () => {
    const spec: WidgetSpec = { type: 'grid', columns: 2, children: [{ type: 'divider' }, { type: 'divider' }] };
    expect(widgetChildren(spec)).toHaveLength(2);
  });

  it('devolve array vazio para nó folha', () => {
    expect(widgetChildren({ type: 'heading', text: 'x' })).toEqual([]);
  });

  it('devolve array vazio quando children está ausente/malformado', () => {
    expect(widgetChildren({ type: 'stack' } as unknown as WidgetSpec)).toEqual([]);
  });
});

/**
 * O nó de RELATÓRIO — a ligação a dados que o v1 não tinha.
 *
 * Ele nomeia um relatório do catálogo em vez de embutir a consulta: um `source:` inline poria
 * semântica de agregação, permissão e teto de varredura dentro de um DSL de layout.
 */
describe('nó report', () => {
  it('é um nó conhecido', () => {
    expect(isWidgetSpec({ type: 'report', report: 'faturamento' })).toBe(true);
    expect(WIDGET_NODE_TYPES).toContain('report');
  });

  it('não tem filhos — o relatório se desenha inteiro', () => {
    expect(widgetChildren({ type: 'report', report: 'faturamento' })).toEqual([]);
  });

  it('um nó DESCONHECIDO continua sendo recusado — acrescentar um tipo não abre a porta', () => {
    expect(isWidgetSpec({ type: 'sankey', data: [] })).toBe(false);
  });
});

describe('painel com dados', () => {
  it('a barra vence o fixo; ausente na barra, vale o fixo; vazia é "sem restrição"', () => {
    const node = { prompts: { period: 'this-year', city: 'Recife' }, bind: { period: 'when', city: 'where' } };

    expect(resolveWidgetAnswers(node, { when: 'this-month' })).toEqual({ period: 'this-month', city: 'Recife' });
    expect(resolveWidgetAnswers(node, {})).toEqual({ period: 'this-year', city: 'Recife' });
    expect(resolveWidgetAnswers(node, { where: '' })).toEqual({ period: 'this-year', city: null });
  });

  it('lista o que a árvore usa da ligação a dados', () => {
    expect(widgetDataFeatures({
      type: 'filters',
      filters: [],
      children: [
        { type: 'metric', label: 'x', report: 'r' },
        { type: 'grid', children: [{ type: 'report', report: 'r', view: 'chart', bind: { a: 'b' } }] },
      ],
    })).toEqual(['filters', 'metric.report', 'report.bind', 'report.view']);
    expect(widgetDataFeatures({ type: 'report', report: 'r' })).toEqual([]);
  });

  it('a barra é nó de layout: os filhos dela são renderizados', () => {
    expect(widgetChildren({ type: 'filters', filters: [], children: [{ type: 'divider' }] })).toEqual([{ type: 'divider' }]);
  });
});

describe('filtro de escolha na barra', () => {
  it('a escolha vai como LISTA, inclusive a de um — é o que `eq` e `in` do relatório entendem', () => {
    expect(widgetFilterAnswer({ control: 'record' }, ['c1', 'c2'])).toEqual(['c1', 'c2']);
    expect(widgetFilterAnswer({ control: 'lookup' }, 'active')).toEqual(['active']);
    expect(widgetFilterAnswer({ control: 'record' }, ['', ' '])).toEqual([]);
    expect(widgetFilterAnswer({ control: 'record' }, null)).toEqual([]);
  });

  it('período e texto continuam texto', () => {
    expect(widgetFilterAnswer({ control: 'period' }, 'this-month')).toBe('this-month');
    expect(widgetFilterAnswer({}, 'Recife')).toBe('Recife');
    expect(widgetFilterAnswer({}, null)).toBe('');
  });

  it('a escolha esvaziada é "sem restrição", como o texto apagado', () => {
    expect(resolveWidgetAnswers({ bind: { client: 'c' } }, { c: [] })).toEqual({ client: null });
    expect(resolveWidgetAnswers({ bind: { client: 'c' } }, { c: ['c1'] })).toEqual({ client: ['c1'] });
  });

  it('cobra o kernel da escolha, e não só o da barra', () => {
    const features = widgetDataFeatures({
      type: 'filters',
      filters: [
        { key: 'when', control: 'period' },
        { key: 'client', control: 'record', collection: 'clients' },
        { key: 'status', control: 'lookup', collection: 'statuses' },
      ],
      children: [],
    });
    expect(features).toEqual(['filters', 'filters.record', 'filters.lookup']);
    expect(widgetFeatureSinceKernel('filters')).toBe(WIDGET_DATA_SINCE_KERNEL);
    expect(widgetFeatureSinceKernel('filters.record')).toBe(WIDGET_FILTER_CHOICE_SINCE_KERNEL);
    expect(widgetFeatureSinceKernel('filters.lookup')).toBe(WIDGET_FILTER_CHOICE_SINCE_KERNEL);
  });
});

describe('filtro de registro que começa no container (#123)', () => {
  it('só responde o `record` declarado, sobre a tela de container', () => {
    const filter = { control: 'record' as const, fromContainer: true };
    expect(widgetFilterAnsweredByContainer(filter, 'accounts', 'accounts')).toBe(true);
    expect(widgetFilterAnsweredByContainer(filter, 'entries', 'accounts')).toBe(false);
    expect(widgetFilterAnsweredByContainer(filter, 'accounts', null)).toBe(false);
    expect(widgetFilterAnsweredByContainer({ control: 'record' }, 'accounts', 'accounts')).toBe(false);
    expect(widgetFilterAnsweredByContainer({ control: 'lookup', fromContainer: true }, 'accounts', 'accounts')).toBe(false);
  });

  it('cobra o kernel dele — só no filtro de registro', () => {
    const features = (control: 'record' | 'text') => widgetDataFeatures({
      type: 'filters',
      filters: [{ key: 'account', control, collection: 'accounts', fromContainer: true }],
      children: [],
    });
    expect(features('record')).toEqual(['filters', 'filters.record', 'filters.record.container']);
    expect(features('text')).toEqual(['filters']);
    expect(widgetFeatureSinceKernel('filters.record.container')).toBe(WIDGET_FILTER_CONTAINER_SINCE_KERNEL);
  });
});
