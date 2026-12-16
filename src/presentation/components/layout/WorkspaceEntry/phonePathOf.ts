import { parseDeepLinkHash, parseMicroteiaTabKey, isAppLinkPath } from '../../../../infrastructure/deeplink/deepLinkUtils';
import { MOBILE_PATH, mobileTabPath } from '../../../../shared/constants/mobilePaths';

/**
 * O endereço do celular que corresponde a um do computador. O link do push, do e-mail e do "copiar link" é
 * um só (`/microteia/<aba>?tenant=`), e quem o recebe é que decide em que casca ele abre — o escritório
 * segue na consulta, para a casca trocar antes de mostrar o registro.
 */
export const phonePathOf = (pathname: string, search: string, hash: string): string => {
  const tabKey = parseDeepLinkHash(hash) ?? (isAppLinkPath(pathname) ? parseMicroteiaTabKey(pathname) : null);
  return `${tabKey ? mobileTabPath(tabKey) : MOBILE_PATH}${search}`;
};
