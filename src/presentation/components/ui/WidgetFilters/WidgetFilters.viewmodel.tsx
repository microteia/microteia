import { useCallback, useMemo, useState } from 'react';
import { useLabel } from '../../../shared/i18n/useT';
import { useWidgetOwner } from '../../../shared/widgetFilterContext';
import { useWidgetChoiceField } from '../../../shared/widgetChoiceField';
import { useReportPeriodOptions } from '../../../shared/useReportPeriodOptions';
import type { ReportPeriodOption } from '../../../shared/useReportPeriodOptions';
import { useWorkingContainer } from '../../../../stores/useWorkingContainer';
import {
  isWidgetChoiceFilter, widgetFilterAnswer, widgetFilterAnsweredByContainer,
} from '../../../../domain/schema/ui/widgetSpec';
import type { WidgetFilter } from '../../../../domain/schema/ui/widgetSpec';
import type { CustomFieldValue, FieldDefinition } from '../../../../domain/entities';

export interface WidgetFilterField {
  key: string;
  label: string;
  /** `choice` escolhe do que o escritório tem (`record` / `lookup`), pelo `field`. */
  kind: 'period' | 'text' | 'choice';
  /** A resposta de `period` e `text`. */
  text: string;
  /** As opções de `period`: os `periods` do filtro, ou os nomeados. */
  periodOptions: ReportPeriodOption[];
  /** O campo e a resposta de `choice` — o mesmo controle do filtro do relatório. */
  field?: FieldDefinition;
  value: CustomFieldValue;
}

export interface WidgetFiltersViewModel {
  fields: WidgetFilterField[];
  setValue: (key: string, value: CustomFieldValue) => void;
  /**
   * Só os filtros com estado — tocados, começados no container ou com padrão —, na forma do relatório.
   * Ver `resolveWidgetAnswers`.
   */
  values: Readonly<Record<string, unknown>>;
}

/**
 * A resposta inicial na forma do CONTROLE: a escolha de vários é uma lista, a de um é um texto, e os
 * demais são texto. `default: 'active'` numa escolha de vários é a lista com aquela opção.
 */
const controlValueOf = (filter: WidgetFilter, value: string | string[] | undefined): CustomFieldValue => {
  if (!isWidgetChoiceFilter(filter)) return typeof value === 'string' ? value : '';
  const chosen = (Array.isArray(value) ? value : [value]).filter((one): one is string => typeof one === 'string');
  return filter.multi === false ? chosen[0] ?? '' : chosen;
};

/** A escolha que é exatamente o container — e nada mais. */
const isOnly = (value: CustomFieldValue, id: string): boolean => {
  const chosen = Array.isArray(value) ? value : [value];
  return chosen.length === 1 && chosen[0] === id;
};

const textOf = (value: CustomFieldValue | undefined): string => (typeof value === 'string' ? value : '');

/**
 * A barra de filtros de um painel. Guarda as respostas e as entrega por contexto; quem as usa é o nó
 * que as liga (`bind`). Muda a resposta, cada relatório ligado roda de novo — e só ele.
 */
export const useWidgetFiltersViewModel = (filters: WidgetFilter[]): WidgetFiltersViewModel => {
  const label = useLabel();
  const choiceField = useWidgetChoiceField(useWidgetOwner());
  const { collection: containerCollection, selectedId: containerId } = useWorkingContainer();
  const declared = useMemo(
    () => (Array.isArray(filters) ? filters : []).filter((filter) => typeof filter?.key === 'string' && filter.key !== ''),
    [filters],
  );
  // Só o que o LEITOR respondeu. O container e o padrão são derivados a cada render: é o que faz a troca de
  // container no topo chegar ao filtro que ainda o segue, sem efeito que copie uma coisa na outra (#123).
  const [touched, setTouched] = useState<Record<string, CustomFieldValue>>({});

  const periodOptionsOf = useReportPeriodOptions();

  /** O campo de cada filtro de escolha que o escritório tem — `null` tira o filtro da barra. */
  const choiceFields = useMemo(
    () => new Map(declared
      .filter((filter) => isWidgetChoiceFilter(filter))
      .map((filter) => [filter.key, choiceField(filter, filter.label ? label(filter.label) : filter.key)] as const)),
    [declared, choiceField, label],
  );

  /** O container como resposta inicial (#123); `null` sem escolha — "Todos os meus" —, quando vale o `default`. */
  const containerStart = useCallback((filter: WidgetFilter): string | null => (
    containerId && widgetFilterAnsweredByContainer(filter, choiceFields.get(filter.key)?.refEntity, containerCollection)
      ? containerId
      : null
  ), [containerId, containerCollection, choiceFields]);

  /** A resposta de cada filtro que TEM uma: a do leitor, senão o container, senão o padrão do autor. */
  const values = useMemo(
    () => Object.fromEntries(declared.flatMap((filter): [string, CustomFieldValue][] => {
      if (Object.prototype.hasOwnProperty.call(touched, filter.key)) return [[filter.key, touched[filter.key]]];
      const start = containerStart(filter);
      if (start !== null) return [[filter.key, controlValueOf(filter, start)]];
      return filter.default !== undefined ? [[filter.key, controlValueOf(filter, filter.default)]] : [];
    })),
    [declared, touched, containerStart],
  );

  const fields = useMemo<WidgetFilterField[]>(
    () => declared.flatMap((filter): WidgetFilterField[] => {
      const name = filter.label ? label(filter.label) : filter.key;
      const value = values[filter.key] ?? null;
      if (isWidgetChoiceFilter(filter)) {
        const field = choiceFields.get(filter.key);
        return field ? [{ key: filter.key, label: name, kind: 'choice', text: '', periodOptions: [], field, value }] : [];
      }
      const kind = filter.control === 'period' ? 'period' : 'text';
      const text = textOf(value);
      const periodOptions = kind === 'period' ? periodOptionsOf(filter.periods, text) : [];
      return [{ key: filter.key, label: name, kind, text, periodOptions, value }];
    }),
    [declared, values, label, choiceFields, periodOptionsOf],
  );

  const answers = useMemo(
    () => Object.fromEntries(
      declared
        .filter((filter) => Object.prototype.hasOwnProperty.call(values, filter.key))
        .map((filter) => [filter.key, widgetFilterAnswer(filter, values[filter.key])]),
    ),
    [declared, values],
  );

  const setValue = useCallback(
    (key: string, value: CustomFieldValue) => setTouched((current) => {
      // Escolher de volta o próprio container é DEIXAR de mexer: o filtro volta a segui-lo, e a troca no topo
      // o atualiza — a mesma regra do filtro do relatório (#120).
      const filter = declared.find((one) => one.key === key);
      const start = filter ? containerStart(filter) : null;
      if (start !== null && isOnly(value, start)) {
        const released = { ...current };
        delete released[key];
        return released;
      }
      return { ...current, [key]: value };
    }),
    [declared, containerStart],
  );

  return { fields, setValue, values: answers };
};
