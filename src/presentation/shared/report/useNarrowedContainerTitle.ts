import { useCallback, useMemo } from 'react';
import { useWorkingContainer } from '../../../stores/useWorkingContainer';
import { useRecords } from '../../../stores/useRecords';
import { useRecordDemand } from '../../../stores/useRecordDemand';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';

/**
 * O nome do container que estreitou um relatório (#107), pelo título do registro — dado do escritório,
 * que não se traduz. O registro que a assinatura não trouxe (o container mandado à mão, que a pessoa
 * não vê) aparece pelo id: dizer que estreitou importa mais que o nome.
 */
export const useNarrowedContainerTitle = (): ((id: string | null | undefined) => string | null) => {
  const { collection } = useWorkingContainer();
  const { recordsByCollection } = useRecords();
  const { getDefinition } = useScreenDefinitions();
  useRecordDemand(useMemo(() => (collection ? [collection] : []), [collection]));

  const titleField = collection ? getDefinition(collection)?.titleFieldKey ?? '' : '';
  const records = collection ? recordsByCollection[collection] : undefined;
  return useCallback((id) => {
    if (!id) return null;
    const record = (records ?? []).find((one) => one.id === id) as Record<string, unknown> | undefined;
    return String(record?.[titleField] ?? id);
  }, [records, titleField]);
};
