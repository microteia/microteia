import { lazy } from 'react';
import { readShellPreference } from '../../../../infrastructure/device/shellPreference';
import { isMobilePath } from '../../../../shared/constants/mobilePaths';

const loadDesktop = () => import('../WorkspaceShell');
const loadPhone = () => import('../MobileShell');

export const DesktopShell = lazy(async () => ({ default: (await loadDesktop()).WorkspaceShell }));
export const PhoneShell = lazy(async () => ({ default: (await loadPhone()).MobileShell }));

/**
 * A casca que vai abrir já é pedida junto com o app, e não quando a entrada do escritório termina: sem
 * isto o arquivo só começaria a baixar depois do login e das permissões, e a espera se somaria.
 */
if (typeof window !== 'undefined') {
  const phone = isMobilePath(window.location.pathname) || readShellPreference() === 'phone';
  // A falha reaparece no próprio `lazy`, que é quem tem onde mostrá-la.
  (phone ? loadPhone() : loadDesktop()).catch(() => undefined);
}
