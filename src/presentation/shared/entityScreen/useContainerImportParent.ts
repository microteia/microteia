import { useMemo } from 'react';
import { useWorkingContainer } from '../../../stores/useWorkingContainer';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useRecords } from '../../../stores/useRecords';
import { useRecordDemand } from '../../../stores/useRecordDemand';
import { directContainerField, readMemberVisibility } from '../../../domain/schema/memberVisibility';

export interface ContainerImportParent {
  fieldKey: string;
  recordId: string;
  /** O título do registro escolhido — dado do escritório, que não se traduz. */
  title: string;
}

/**
 * O container de trabalho como o PAI da importação (#119): a lista de uma tela que aponta direto a tela de
 * container, aberta pelo menu, já mostra só os registros dele e cria nele — a importação faz o mesmo, e o
 * vínculo sai do arquivo. A escolha que a pessoa já não vê é descartada como no `RecordStore`: assim que a
 * lista do container chega sem ela; antes disso vale, e o servidor recusa o que ela não lê.
 */
export const useContainerImportParent = (collection: string): ContainerImportParent | null => {
  const { collection: containerCollection, selectedId } = useWorkingContainer();
  const { getDefinition } = useScreenDefinitions();
  const { recordsByCollection } = useRecords();
  useRecordDemand(useMemo(() => (containerCollection ? [containerCollection] : []), [containerCollection]));

  const fieldKey = directContainerField(readMemberVisibility(getDefinition(collection)?.memberVisibility), containerCollection);
  const titleField = containerCollection ? getDefinition(containerCollection)?.titleFieldKey ?? '' : '';
  const loaded = containerCollection ? recordsByCollection[containerCollection] : undefined;

  return useMemo(() => {
    if (!fieldKey || !selectedId) return null;
    const record = loaded?.find((one) => one.id === selectedId) as Record<string, unknown> | undefined;
    if (loaded && !record) return null;
    const title = record && titleField ? String(record[titleField] ?? '') : '';
    return { fieldKey, recordId: selectedId, title: title || selectedId };
  }, [fieldKey, selectedId, loaded, titleField]);
};
