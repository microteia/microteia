import { useLocation } from 'react-router-dom';
import { useShellPreference } from '../../../../stores/useShellPreference';
import { isMobilePath } from '../../../../shared/constants/mobilePaths';
import { phonePathOf } from './phonePathOf';

export type WorkspaceEntryViewModel =
  | { kind: 'desktop' }
  | { kind: 'phone' }
  | { kind: 'redirect'; to: string };

/**
 * Qual casca abre. O endereço `/m` é da casca móvel em qualquer aparelho; nos outros, vale a escolha deste
 * aparelho — que, sem escolha nenhuma, é a versão de celular num telefone e a completa no resto.
 */
export const useWorkspaceEntryViewModel = (): WorkspaceEntryViewModel => {
  const { pathname, search, hash } = useLocation();
  const preference = useShellPreference();
  if (isMobilePath(pathname)) return { kind: 'phone' };
  if (preference === 'phone') return { kind: 'redirect', to: phonePathOf(pathname, search, hash) };
  return { kind: 'desktop' };
};
