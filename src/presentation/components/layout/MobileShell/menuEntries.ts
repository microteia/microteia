import type { ScreenDefinition } from '../../../../domain/entities';
import type { UiNavBadge, UiNavMetadata } from '../../../../domain/schema/ui/uiExtensionPoints';
import { isOwnedByParentScreen } from '../../../../domain/services/screenDataCollection';
import { buildListTabKey, parseDynamicTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import type { NavEntry } from '../../../shared/useNavTarget';

export interface MobileMenuEntry {
  /** Única na lista. Dois atalhos para a mesma tela, cada um com o seu filtro, são dois itens. */
  key: string;
  entry: NavEntry;
  label: string;
  icon: string;
  badge?: UiNavBadge;
}

export interface MobileMenuSource {
  /** Os itens de menu que a pessoa pode ver, na ordem do computador (`visibleNavItems`). */
  navItems: UiNavMetadata[];
  /** Para onde o item leva neste escritório, ou `null` — com a permissão de leitura já conferida. */
  resolveEntry: (item: UiNavMetadata) => NavEntry | null;
  /** As telas ligadas que a pessoa pode LER. */
  screens: ScreenDefinition[];
  isMobilePage: (tabKey: string) => boolean;
  /** As páginas que já têm lugar na barra de baixo: no menu, apareceriam duas vezes. */
  barPageKeys: ReadonlySet<string>;
}

/** Sem posição declarada, depois das que declaram — e entre si, na ordem do computador. */
const UNPLACED = Number.POSITIVE_INFINITY;

/**
 * O menu do celular: as telas que declaram `mobile.enabled` e as páginas que declaram `mobile`. O atalho
 * que já existe no menu do computador vem com tudo o que ele tem — rótulo, filtro, selo —; a tela sem
 * atalho entra pelo próprio nome, mesmo a que se esconde da barra lateral, porque ligá-la no celular é
 * uma declaração mais específica que aquela. A filha só entra por um atalho: solta, seria uma lista sem o
 * pai de que ela depende.
 */
export const mobileMenuEntries = (source: MobileMenuSource): MobileMenuEntry[] => {
  const { navItems, resolveEntry, screens, isMobilePage, barPageKeys } = source;
  const byId = new Map(screens.map((screen) => [screen.id, screen]));
  const covered = new Set<string>();
  const placed: { order: number; item: MobileMenuEntry }[] = [];

  navItems.forEach((nav, index) => {
    const entry = resolveEntry(nav);
    if (!entry || barPageKeys.has(entry.tabKey)) return;
    const dynamic = parseDynamicTabKey(entry.tabKey);
    const screen = byId.get(dynamic?.kind === 'list' ? dynamic.screenKey : entry.tabKey);
    if (screen ? screen.mobile?.enabled !== true : !isMobilePage(entry.tabKey)) return;
    if (screen) covered.add(screen.id);
    placed.push({
      order: screen?.mobile?.order ?? UNPLACED,
      item: { key: `${index}:${entry.tabKey}`, entry, label: nav.label, icon: nav.icon, badge: nav.badge },
    });
  });

  for (const screen of screens) {
    if (screen.mobile?.enabled !== true || covered.has(screen.id) || isOwnedByParentScreen(screen)) continue;
    const tabKey = buildListTabKey(screen.id);
    placed.push({
      order: screen.mobile.order ?? UNPLACED,
      item: { key: tabKey, entry: { tabKey }, label: screen.titlePlural, icon: screen.icon },
    });
  }

  return placed.sort((a, b) => (a.order === b.order ? 0 : a.order - b.order)).map(({ item }) => item);
};
