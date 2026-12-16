import type { MobileScreenDeclaration } from '../../../../../domain/schema/ui/mobileScreen';

export interface MobileFormState {
  enabled: boolean;
  /** Texto, porque vazio é uma resposta: a tela fica depois das que têm posição. */
  order: string;
  /** As `key`s das ações que o celular oferece, na ordem. `null` = todas as do registro. */
  actions: string[] | null;
}

export const EMPTY_MOBILE_FORM: MobileFormState = { enabled: false, order: '', actions: null };

export const toMobileForm = (mobile: MobileScreenDeclaration | null | undefined): MobileFormState => ({
  enabled: mobile?.enabled === true,
  order: mobile?.order === undefined || mobile.order === null ? '' : String(mobile.order),
  actions: mobile?.actions ? [...mobile.actions] : null,
});

/**
 * Desligada, a declaração é gravada com `enabled: false`, e não apagada: é ela que segura a escolha do
 * escritório quando a extensão dona da tela se atualiza (`mergeMobileScreen`). Pela mesma razão, voltar a
 * "todas" numa tela que tinha lista (`declared`) grava `null`: a chave ausente deixaria a lista do pacote voltar.
 */
export const fromMobileForm = (
  form: MobileFormState,
  declared?: MobileScreenDeclaration | null,
): MobileScreenDeclaration => {
  const order = form.order.trim() === '' ? Number.NaN : Number(form.order);
  return {
    enabled: form.enabled,
    ...(Number.isFinite(order) ? { order } : {}),
    ...(form.actions ? { actions: form.actions } : declared?.actions === undefined ? {} : { actions: null }),
  };
};

/** Põe ou tira a ação da lista; a que entra vai para o fim. */
export const toggleMobileAction = (actions: readonly string[], key: string): string[] =>
  (actions.includes(key) ? actions.filter((one) => one !== key) : [...actions, key]);

/** Troca a ação de lugar com a vizinha. Nas pontas, fica onde está. */
export const moveMobileAction = (actions: readonly string[], key: string, step: -1 | 1): string[] => {
  const from = actions.indexOf(key);
  const to = from + step;
  if (from < 0 || to < 0 || to >= actions.length) return [...actions];
  const next = [...actions];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};
