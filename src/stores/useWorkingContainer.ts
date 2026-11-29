import { createContext, useContext } from 'react';

/**
 * O CONTAINER DE TRABALHO (#74): o registro da tela declarada `memberVisibility.container` em que o
 * membro está trabalhando agora. É filtro de quem já vê — nunca permissão —, e só existe no escritório
 * que declarou uma tela de container.
 */
export interface WorkingContainerContextValue {
  /** A coleção da tela de container do escritório; `null` quando ele não declarou nenhuma. */
  collection: string | null;
  /** O registro escolhido; `null` = "todos os meus". */
  selectedId: string | null;
  select: (id: string | null) => void;
}

export const WorkingContainerContext = createContext<WorkingContainerContextValue>({
  collection: null,
  selectedId: null,
  select: () => undefined,
});

export const useWorkingContainer = (): WorkingContainerContextValue => useContext(WorkingContainerContext);
