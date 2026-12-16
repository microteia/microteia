/** As rotas da casca móvel. Ver "Casca móvel" no `ARCHITECTURE.md`. */
export const MOBILE_PATH = '/m';
export const MOBILE_MORE_PATH = `${MOBILE_PATH}/more`;

const MOBILE_TAB_PREFIX = `${MOBILE_PATH}/t/`;

export const isMobilePath = (pathname: string): boolean =>
  pathname === MOBILE_PATH || pathname.startsWith(`${MOBILE_PATH}/`);

/** O endereço que mostra uma aba do espaço de trabalho no celular — a mesma chave que a aba tem no computador. */
export const mobileTabPath = (tabKey: string): string => `${MOBILE_TAB_PREFIX}${encodeURIComponent(tabKey)}`;

export type MobileLocation = { kind: 'menu' } | { kind: 'more' } | { kind: 'tab'; tabKey: string };

export const parseMobilePath = (pathname: string): MobileLocation => {
  if (pathname === MOBILE_MORE_PATH) return { kind: 'more' };
  if (!pathname.startsWith(MOBILE_TAB_PREFIX)) return { kind: 'menu' };
  const raw = pathname.slice(MOBILE_TAB_PREFIX.length);
  if (!raw) return { kind: 'menu' };
  try {
    return { kind: 'tab', tabKey: decodeURIComponent(raw) };
  } catch {
    return { kind: 'tab', tabKey: raw };
  }
};
