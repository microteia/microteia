import type { AppInstallOffer } from '../../domain/entities/AppInstall';
import type { IAppInstallService } from '../../domain/repositories/IAppInstallService';

/** Só o Chromium dispara; não está nos tipos do DOM porque não é padrão. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
}

const DISMISSED_KEY = 'microteia:installDismissed';

/** O corte do Android entre telefone e tablet (`sw600dp`), medido no lado menor: vale deitado também. */
const PHONE_MAX_SIDE = 600;

const isPhone = (): boolean =>
  window.matchMedia('(pointer: coarse)').matches
  && Math.min(window.screen.width, window.screen.height) < PHONE_MAX_SIDE;

/** Aberto pelo ícone, e não numa aba. O Safari só diz pela propriedade dele em versões antigas. */
const isInstalled = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIPhone = (): boolean => /iPhone|iPod/.test(navigator.userAgent);

// Navegação privada e armazenamento bloqueado lançam no acesso: o convite volta na próxima visita.
const readDismissed = (): boolean => {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) !== null;
  } catch {
    return false;
  }
};

let pending: BeforeInstallPromptEvent | null = null;
let dismissed = false;
const listeners = new Set<() => void>();

const change = (): void => listeners.forEach((listener) => listener());

/**
 * Ouve desde o carregamento do MÓDULO, e não da montagem de quem mostra o convite: o navegador dispara
 * `beforeinstallprompt` uma vez só, em geral enquanto a pessoa ainda está entrando, e não o repete.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Sem isto o Chrome do Android mostra a faixa dele, por cima da nossa. No computador o ícone de
    // instalar da barra de endereço continua lá.
    event.preventDefault();
    pending = event as BeforeInstallPromptEvent;
    change();
  });
  window.addEventListener('appinstalled', () => {
    pending = null;
    change();
  });
}

export class BrowserAppInstallService implements IAppInstallService {
  offer(): AppInstallOffer {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'none';
    if (!isPhone() || isInstalled() || dismissed || readDismissed()) return 'none';
    if (pending) return 'prompt';
    return isIPhone() ? 'manual' : 'none';
  }

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async install(): Promise<void> {
    const event = pending;
    if (!event) return;
    // O evento vale para UM diálogo. Recusado, o navegador manda outro quando achar que é hora.
    pending = null;
    change();
    await event.prompt();
  }

  dismiss(): void {
    dismissed = true;
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Fica dispensado só até recarregar — ver `readDismissed`.
    }
    change();
  }
}
