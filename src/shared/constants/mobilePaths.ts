/** As rotas da casca móvel. Ver "Casca móvel" no `ARCHITECTURE.md`. */
export const MOBILE_PATH = '/m';
export const MOBILE_MORE_PATH = `${MOBILE_PATH}/more`;

const MOBILE_TAB_PREFIX = `${MOBILE_PATH}/t/`;
const MOBILE_PANEL_PREFIX = `${MOBILE_PATH}/p/`;

export const isMobilePath = (pathname: string): boolean =>
  pathname === MOBILE_PATH || pathname.startsWith(`${MOBILE_PATH}/`);

/** O endereço que mostra uma aba do espaço de trabalho no celular — a mesma chave que a aba tem no computador. */
export const mobileTabPath = (tabKey: string): string => `${MOBILE_TAB_PREFIX}${encodeURIComponent(tabKey)}`;

/** O endereço de um painel do dock, que no celular é uma tela inteira (#160). */
export const mobilePanelPath = (panelKey: string): string => `${MOBILE_PANEL_PREFIX}${encodeURIComponent(panelKey)}`;

export type MobileLocation =
  | { kind: 'menu' }
  | { kind: 'more' }
  | { kind: 'tab'; tabKey: string }
  | { kind: 'panel'; panelKey: string };

const decode = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

export const parseMobilePath = (pathname: string): MobileLocation => {
  if (pathname === MOBILE_MORE_PATH) return { kind: 'more' };
  const panelKey = pathname.startsWith(MOBILE_PANEL_PREFIX) ? pathname.slice(MOBILE_PANEL_PREFIX.length) : '';
  if (panelKey) return { kind: 'panel', panelKey: decode(panelKey) };
  const tabKey = pathname.startsWith(MOBILE_TAB_PREFIX) ? pathname.slice(MOBILE_TAB_PREFIX.length) : '';
  return tabKey ? { kind: 'tab', tabKey: decode(tabKey) } : { kind: 'menu' };
};
