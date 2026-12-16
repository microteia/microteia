import { createContext, useContext } from 'react';

/**
 * Em que casca o espaço de trabalho está sendo mostrado. É a CASCA, e não o aparelho: quem escolheu a
 * versão completa num telefone está em `desktop`, e quem abriu `/m` no computador está em `phone`.
 */
export type WorkspaceDevice = 'desktop' | 'phone';

export const WorkspaceDeviceContext = createContext<WorkspaceDevice>('desktop');

/** O padrão é o computador: a peça usada fora de uma casca (o portal, uma pré-visualização) não muda. */
export const useWorkspaceDevice = (): WorkspaceDevice => useContext(WorkspaceDeviceContext);
