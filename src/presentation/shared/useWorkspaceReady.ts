import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../stores/useAuth';
import { useAuthorization } from '../../stores/useAuthorization';
import { useInstalledExtensions } from '../../stores/useInstalledExtensions';
import { useInstalledCodeTrust } from '../../stores/useExtensionCodeTrust';
import { useTenant } from '../../stores/useTenant';
import { PORTAL_PATH } from '../pages/Portal/portalPaths';

/**
 * As permissões e as páginas deste escritório já respondem de verdade. As permissões só valem quando o
 * documento de membro DESTE escritório chegou: até lá `canAny` diz não, e uma tela restrita seria pulada.
 * As páginas de extensão só existem depois da lista instalada e da confiança de código (o hash é
 * assíncrono).
 */
export const useWorkspaceReady = (): boolean => {
  const { user } = useAuth();
  const { currentTenant, members } = useTenant();
  const { isLoading, isUnrestricted } = useAuthorization();
  const { isLoaded } = useInstalledExtensions();
  const { ready } = useInstalledCodeTrust();
  const memberLoaded = isUnrestricted || members.some(
    (member) => member.tenantId === currentTenant?.id && member.userId === user?.id,
  );
  return isLoaded && ready && !isLoading && memberLoaded;
};

/** Quem só é convidado de portal não tem espaço de trabalho, em casca nenhuma. */
export const usePortalOnlyRedirect = (): void => {
  const { portalOnly } = useTenant();
  const navigate = useNavigate();
  useEffect(() => {
    if (portalOnly) navigate(PORTAL_PATH, { replace: true });
  }, [portalOnly, navigate]);
};
