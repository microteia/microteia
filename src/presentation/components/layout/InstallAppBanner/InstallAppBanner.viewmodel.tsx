import { useCallback, useSyncExternalStore } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useBrand } from '../../../shared/brand/useBrand';
import { useT } from '../../../shared/i18n/useT';

export interface InstallAppBannerViewModel {
  visible: boolean;
  message: string;
  /** Ausente quando só a pessoa pode instalar, pelo menu do navegador. */
  installLabel: string | null;
  dismissLabel: string;
  install: () => void;
  dismiss: () => void;
}

export const useInstallAppBannerViewModel = (): InstallAppBannerViewModel => {
  const { appInstallService } = useDI();
  const { name } = useBrand();
  const t = useT('core.ui');

  const subscribe = useCallback((listener: () => void) => appInstallService.subscribe(listener), [appInstallService]);
  const readOffer = useCallback(() => appInstallService.offer(), [appInstallService]);
  const offer = useSyncExternalStore(subscribe, readOffer);

  const install = useCallback(() => {
    // Recusar o diálogo do navegador não é erro: a pessoa respondeu, e não há o que dizer a ela.
    appInstallService.install().catch(() => undefined);
  }, [appInstallService]);
  const dismiss = useCallback(() => appInstallService.dismiss(), [appInstallService]);

  return {
    visible: offer !== 'none',
    message: t(offer === 'manual' ? 'install-app.manual' : 'install-app.prompt', { name }),
    installLabel: offer === 'prompt' ? t('install-app.install') : null,
    dismissLabel: t('install-app.dismiss'),
    install,
    dismiss,
  };
};
