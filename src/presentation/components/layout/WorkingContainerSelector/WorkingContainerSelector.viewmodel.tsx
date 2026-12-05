import { useCallback, useMemo, useState } from 'react';
import { useWorkingContainer } from '../../../../stores/useWorkingContainer';
import { useRecords } from '../../../../stores/useRecords';
import { useRecordDemand } from '../../../../stores/useRecordDemand';
import { useScreenDefinitions } from '../../../../stores/useScreenDefinitions';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { useLabel, useT } from '../../../shared/i18n/useT';
import { parseDynamicTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import { readMemberVisibility, visibilityRootCollection } from '../../../../domain/schema/memberVisibility';
import { screenDataCollection } from '../../../../domain/services/screenDataCollection';

/** O valor do seletor para "todos os meus" — o `SearchSelect` não aceita `null`. */
const ALL = '';

export interface WorkingContainerSelectorViewModel {
  /** O escritório declarou uma tela de container — sem ela, o seletor não aparece. */
  visible: boolean;
  /** O título da tela de container: vai no tooltip do ícone, que é o que a barra mostra no lugar dele (#116). */
  label: string;
  /** O ícone que a tela de container declara — o mesmo da barra lateral. */
  icon: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  /** A troca espera confirmação: ela fecha as abas do container anterior. */
  confirm: { open: boolean; message: string };
  confirmSwitch: () => void;
  cancelSwitch: () => void;
}

/**
 * O seletor do container de trabalho (#74). As opções são os registros do container que a pessoa VÊ —
 * a assinatura da coleção, já filtrada pela regra. Trocar fecha as abas presas ao container anterior
 * (as listas e os registros das telas que herdam dele); as outras ficam. Não há registro de edição não
 * salva no app, e por isso a troca pergunta antes sempre que houver aba a fechar — nada some calado.
 */
export const useWorkingContainerSelectorViewModel = (): WorkingContainerSelectorViewModel => {
  const { collection, selectedId, select } = useWorkingContainer();
  const { recordsByCollection } = useRecords();
  const { definitions, getDefinition } = useScreenDefinitions();
  const { panels, closeTab } = useWorkspace();
  const t = useT('core.records');
  const label = useLabel();
  const [pending, setPending] = useState<string | null>(null);

  useRecordDemand(useMemo(() => (collection ? [collection] : []), [collection]));

  const containerScreen = collection ? getDefinition(collection) : undefined;
  const options = useMemo(() => {
    const titleField = containerScreen?.titleFieldKey ?? '';
    const records = collection ? recordsByCollection[collection] ?? [] : [];
    return [
      { value: ALL, label: t('working-container.all') },
      ...records
        .map((record) => ({ value: record.id, label: String((record as Record<string, unknown>)[titleField] ?? record.id) }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    ];
  }, [collection, containerScreen, recordsByCollection, t]);

  /** As abas que pertencem a uma tela que herda do container — as que a troca fecha. */
  const tiedTabs = useMemo(() => {
    if (!collection) return [];
    const lookup = (target: string) => readMemberVisibility(definitions.find((definition) => definition.id === target)?.memberVisibility);
    return Object.values(panels).flatMap((panel) => panel.tabKeys.flatMap((tabKey) => {
      const info = parseDynamicTabKey(tabKey);
      const screen = info ? getDefinition(info.screenKey) : undefined;
      return screen && visibilityRootCollection(lookup, screenDataCollection(screen)) === collection
        ? [{ tabKey, panelId: panel.id }]
        : [];
    }));
  }, [collection, definitions, panels, getDefinition]);

  const apply = useCallback((value: string) => {
    for (const tab of tiedTabs) closeTab(tab.tabKey, tab.panelId);
    select(value === ALL ? null : value);
  }, [tiedTabs, closeTab, select]);

  const onChange = useCallback((value: string) => {
    if (value === (selectedId ?? ALL)) return;
    if (tiedTabs.length === 0) apply(value);
    else setPending(value);
  }, [selectedId, tiedTabs, apply]);

  const confirmSwitch = useCallback(() => {
    if (pending !== null) apply(pending);
    setPending(null);
  }, [pending, apply]);

  const cancelSwitch = useCallback(() => setPending(null), []);

  return {
    visible: collection !== null,
    label: containerScreen ? label(containerScreen.titleSingular) : '',
    icon: containerScreen?.icon ?? '',
    options,
    value: selectedId ?? ALL,
    onChange,
    confirm: { open: pending !== null, message: t('working-container.switch.message', { count: String(tiedTabs.length) }) },
    confirmSwitch,
    cancelSwitch,
  };
};
