import React, { useCallback, useMemo, useState } from 'react';
import { WorkingContainerContext } from './useWorkingContainer';
import { useTenant } from './useTenant';
import { useScreenDefinitions } from './useScreenDefinitions';
import { containerCollectionOf, readMemberVisibility } from '../domain/schema/memberVisibility';

/** Por escritório: o container escolhido em um não pode valer no outro, onde o id nem existe. */
const storageKeyOf = (tenantId: string): string => `microteia:workingContainer:${tenantId}`;

const readStored = (tenantId: string | null): string | null => {
  if (!tenantId) return null;
  try {
    return localStorage.getItem(storageKeyOf(tenantId)) || null;
  } catch {
    return null;
  }
};

/**
 * A escolha do container de trabalho (#74). Fica ACIMA do `RecordStore` porque é ele que filtra as
 * assinaturas pela escolha; as opções do seletor (os registros do container que a pessoa vê) são lidas
 * do `RecordStore` por quem desenha o seletor. A escolha é lembrada por pessoa e por escritório, no
 * aparelho — a mesma decisão do último escritório escolhido.
 */
export const WorkingContainerStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentTenant } = useTenant();
  const { definitions } = useScreenDefinitions();
  const tenantId = currentTenant?.id ?? null;

  const collection = useMemo(
    () => containerCollectionOf(definitions.map((definition) => [definition.id, readMemberVisibility(definition.memberVisibility)] as const)),
    [definitions],
  );

  // A escolha feita nesta sessão, por escritório; sem ela, vale a guardada no aparelho.
  const [chosenByTenant, setChosenByTenant] = useState<Record<string, string | null>>({});
  const stored = useMemo(() => readStored(tenantId), [tenantId]);

  const select = useCallback((id: string | null) => {
    if (!tenantId) return;
    setChosenByTenant((previous) => ({ ...previous, [tenantId]: id }));
    try {
      if (id) localStorage.setItem(storageKeyOf(tenantId), id);
      else localStorage.removeItem(storageKeyOf(tenantId));
    } catch {
      // Sem armazenamento, a escolha vale só nesta sessão.
    }
  }, [tenantId]);

  const chosen = tenantId && tenantId in chosenByTenant ? chosenByTenant[tenantId] : stored;
  const selectedId = collection ? chosen : null;
  const value = useMemo(() => ({ collection, selectedId, select }), [collection, selectedId, select]);
  return <WorkingContainerContext.Provider value={value}>{children}</WorkingContainerContext.Provider>;
};
