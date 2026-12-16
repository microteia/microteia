import type { MobileScreenDeclaration } from '../../../../../domain/schema/ui/mobileScreen';

export interface MobileFormState {
  enabled: boolean;
  /** Texto, porque vazio é uma resposta: a tela fica depois das que têm posição. */
  order: string;
}

export const EMPTY_MOBILE_FORM: MobileFormState = { enabled: false, order: '' };

export const toMobileForm = (mobile: MobileScreenDeclaration | null | undefined): MobileFormState => ({
  enabled: mobile?.enabled === true,
  order: mobile?.order === undefined || mobile.order === null ? '' : String(mobile.order),
});

/**
 * Desligada, a declaração é gravada com `enabled: false`, e não apagada: é ela que segura a escolha do
 * escritório quando a extensão dona da tela se atualiza (`mergeMobileScreen`).
 */
export const fromMobileForm = (form: MobileFormState): MobileScreenDeclaration => {
  const order = form.order.trim() === '' ? Number.NaN : Number(form.order);
  return { enabled: form.enabled, ...(Number.isFinite(order) ? { order } : {}) };
};
