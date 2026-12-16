import { isPhone } from './isPhone';

/**
 * A versão que a pessoa escolheu NESTE aparelho. Fica no navegador, e não na conta: a mesma pessoa usa a
 * versão completa no computador e a de celular no telefone, e a conta não sabe qual está na mão dela.
 */
export type ShellPreference = 'phone' | 'full';

const PREFERENCE_KEY = 'microteia:shell';

const listeners = new Set<() => void>();

/** O que vale quando o navegador não guarda nada (navegação privada): a escolha dura até recarregar. */
let chosen: ShellPreference | null = null;

const stored = (): ShellPreference | null => {
  try {
    const value = window.localStorage.getItem(PREFERENCE_KEY);
    return value === 'phone' || value === 'full' ? value : null;
  } catch {
    return null;
  }
};

export const readShellPreference = (): ShellPreference =>
  chosen ?? stored() ?? (isPhone() ? 'phone' : 'full');

export const saveShellPreference = (preference: ShellPreference): void => {
  chosen = preference;
  try {
    window.localStorage.setItem(PREFERENCE_KEY, preference);
  } catch {
    // Vale só até recarregar — ver `chosen`.
  }
  listeners.forEach((listener) => listener());
};

export const subscribeShellPreference = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
