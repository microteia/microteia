import { useMemo } from 'react';
import { useRecords } from '../../stores/useRecords';
import { recordRootScope, visibilityRootCollection } from '../../domain/schema/memberVisibility';
import type { VisibilityRootScope } from '../../domain/schema/memberVisibility';
import { useVisibilityLookup } from './useVisibilityLookup';

/**
 * A raiz em que mora um registro GRAVADO — ele mesmo, numa tela raiz; o carimbo, numa que herda —, para
 * quem mostra o que pertence a ele: a aba de filhos de um registro de outro container (#75) lista os
 * filhos da raiz DELE, e não os do container de trabalho. `null` enquanto não se sabe, e quando `reader` —
 * a coleção de quem vai ler — não herda daquela raiz: a consulta dela segue exatamente como antes.
 */
export const useRecordRoot = (
  collection: string | null | undefined,
  recordId: string | null | undefined,
  reader: string,
): VisibilityRootScope | null => {
  const lookup = useVisibilityLookup();
  const { knownRecordsByCollection } = useRecords();
  const record = collection && recordId
    ? (knownRecordsByCollection[collection] ?? []).find((candidate) => candidate.id === recordId) ?? { id: recordId }
    : null;
  const found = collection ? recordRootScope(lookup, collection, record) : null;
  const scope = found && visibilityRootCollection(lookup, reader) === found.collection ? found : null;
  const rootCollection = scope?.collection ?? null;
  const rootId = scope?.id ?? null;
  return useMemo(
    () => (rootCollection && rootId ? { collection: rootCollection, id: rootId } : null),
    [rootCollection, rootId],
  );
};
