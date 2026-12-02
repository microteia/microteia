import { useCallback, useMemo } from 'react';
import { useLabel, useT } from '../../../../shared/i18n/useT';
import type { SearchSelectOption } from '../../../../components/ui/SearchSelect';
import {
  ROLLUP_GROUP_FIELD_TYPES,
  ROLLUP_MAX_CONDITIONS,
  ROLLUP_MAX_MEASURES,
  ROLLUP_MAX_PER_SCREEN,
  ROLLUP_NUMERIC_FIELD_TYPES,
} from '../../../../../domain/schema/rollupSpec';
import type { RollupFieldInfo } from '../../../../../domain/schema/rollupSpec';
import { addRollupForm } from './screenRollupsForm';
import type { RollupForm, RollupFormCondition, RollupFormMeasure } from './screenRollupsForm';

export interface RollupPanelField extends RollupFieldInfo {
  label: string;
}

/** Um rollup que outra extensão acrescentou à tela por complemento (#104): mostrado, não editado. */
export interface PatchedRollupItem {
  name: string;
  /** Referência `@ns/chave` da extensão, ou vazio. */
  label: string;
  extension: string;
}

export interface ScreenRollupsPanelProps {
  rollups: readonly RollupForm[];
  /** Os de complemento: contam no teto da tela e tomam o nome, mas são da extensão que os acrescentou. */
  patched: readonly PatchedRollupItem[];
  fields: readonly RollupPanelField[];
  /** Os problemas da declaração, já como frase. */
  issues: readonly string[];
  /** A tela veio de uma extensão: os rollups que ela declarar vencem na próxima atualização. */
  fromExtension: boolean;
  onChange: (rollups: RollupForm[]) => void;
}

export interface ScreenRollupsPanelViewModel {
  rollups: readonly RollupForm[];
  patched: readonly PatchedRollupView[];
  groupOptions: SearchSelectOption[];
  numericOptions: SearchSelectOption[];
  conditionOptions: SearchSelectOption[];
  opOptions: SearchSelectOption[];
  canAdd: boolean;
  canAddMeasure: (index: number) => boolean;
  canAddCondition: (index: number) => boolean;
  issues: readonly string[];
  fromExtension: boolean;
  add: () => void;
  remove: (index: number) => void;
  update: (index: number, patch: Partial<RollupForm>) => void;
  addMeasure: (index: number) => void;
  updateMeasure: (index: number, position: number, patch: Partial<RollupFormMeasure>) => void;
  removeMeasure: (index: number, position: number) => void;
  addCondition: (index: number) => void;
  updateCondition: (index: number, position: number, patch: Partial<RollupFormCondition>) => void;
  removeCondition: (index: number, position: number) => void;
}

export interface PatchedRollupView {
  name: string;
  title: string;
  owner: string;
}

const usable = (field: RollupPanelField, types: readonly string[]): boolean =>
  types.includes(field.type) && field.multi !== true && field.derived !== true;

export const useScreenRollupsPanelViewModel = ({
  rollups,
  patched,
  fields,
  issues,
  fromExtension,
  onChange,
}: ScreenRollupsPanelProps): ScreenRollupsPanelViewModel => {
  const t = useT('core.records');
  const label = useLabel();

  const optionsOf = useCallback(
    (types: readonly string[]): SearchSelectOption[] =>
      fields.filter((field) => usable(field, types)).map((field) => ({ value: field.key, label: label(field.label) || field.key })),
    [fields, label],
  );
  const groupOptions = useMemo(() => optionsOf(ROLLUP_GROUP_FIELD_TYPES), [optionsOf]);
  const numericOptions = useMemo(() => optionsOf(ROLLUP_NUMERIC_FIELD_TYPES), [optionsOf]);
  const patchedViews = useMemo<PatchedRollupView[]>(
    () => patched.map((rollup) => ({
      name: rollup.name,
      title: (rollup.label ? label(rollup.label) : '') || rollup.name,
      owner: t('rollup.panel.patched.owner', { extension: rollup.extension }),
    })),
    [patched, label, t],
  );
  const opOptions = useMemo<SearchSelectOption[]>(() => [
    { value: 'sum', label: t('rollup.panel.op.sum') },
    { value: 'count', label: t('rollup.panel.op.count') },
  ], [t]);

  const update = useCallback(
    (index: number, patch: Partial<RollupForm>) =>
      onChange(rollups.map((rollup, position) => (position === index ? { ...rollup, ...patch } : rollup))),
    [rollups, onChange],
  );
  const add = useCallback(() => onChange(addRollupForm(rollups)), [rollups, onChange]);
  const remove = useCallback(
    (index: number) => onChange(rollups.filter((_, position) => position !== index)),
    [rollups, onChange],
  );

  const addMeasure = useCallback(
    (index: number) => update(index, {
      measures: [...rollups[index].measures, { key: '', op: 'sum', field: numericOptions[0]?.value ?? '', label: '' }],
    }),
    [rollups, update, numericOptions],
  );
  const updateMeasure = useCallback(
    (index: number, position: number, patch: Partial<RollupFormMeasure>) => update(index, {
      measures: rollups[index].measures.map((measure, at) => (at === position ? { ...measure, ...patch } : measure)),
    }),
    [rollups, update],
  );
  const removeMeasure = useCallback(
    (index: number, position: number) => update(index, { measures: rollups[index].measures.filter((_, at) => at !== position) }),
    [rollups, update],
  );

  const addCondition = useCallback(
    (index: number) => update(index, { where: [...rollups[index].where, { field: '', equals: '' }] }),
    [rollups, update],
  );
  const updateCondition = useCallback(
    (index: number, position: number, patch: Partial<RollupFormCondition>) => update(index, {
      where: rollups[index].where.map((condition, at) => (at === position ? { ...condition, ...patch } : condition)),
    }),
    [rollups, update],
  );
  const removeCondition = useCallback(
    (index: number, position: number) => update(index, { where: rollups[index].where.filter((_, at) => at !== position) }),
    [rollups, update],
  );

  const canAddMeasure = useCallback((index: number) => rollups[index].measures.length < ROLLUP_MAX_MEASURES, [rollups]);
  const canAddCondition = useCallback((index: number) => rollups[index].where.length < ROLLUP_MAX_CONDITIONS, [rollups]);

  return {
    rollups,
    patched: patchedViews,
    groupOptions,
    numericOptions,
    conditionOptions: groupOptions,
    opOptions,
    canAdd: rollups.length + patched.length < ROLLUP_MAX_PER_SCREEN,
    canAddMeasure,
    canAddCondition,
    issues,
    fromExtension,
    add,
    remove,
    update,
    addMeasure,
    updateMeasure,
    removeMeasure,
    addCondition,
    updateCondition,
    removeCondition,
  };
};
