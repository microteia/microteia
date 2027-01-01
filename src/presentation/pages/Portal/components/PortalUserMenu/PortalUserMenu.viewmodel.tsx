import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { conversationLinkPath } from '../../../../../domain/schema/conversation/conversation';
import { usePortal } from '../../../../../stores/usePortal';

export interface PortalUserMenuViewModel {
  offersConversations: boolean;
  openConversations: () => void;
}

/** Fora do `PortalShellViewModel` de propósito: aquele é a API das cascas de extensão, e isto é só do menu do kernel. */
export const usePortalUserMenuViewModel = (closeMenu: () => void): PortalUserMenuViewModel => {
  const { context, tenantId } = usePortal();
  const navigate = useNavigate();
  return {
    offersConversations: !!tenantId && context?.conversations === true,
    openConversations: useCallback(() => {
      closeMenu();
      if (tenantId) navigate(conversationLinkPath(tenantId));
    }, [closeMenu, navigate, tenantId]),
  };
};
