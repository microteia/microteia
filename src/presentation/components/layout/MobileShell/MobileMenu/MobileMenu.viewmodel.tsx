import { useCallback, useMemo } from 'react';
import { useAuth } from '../../../../../stores/useAuth';
import { useAuthorization } from '../../../../../stores/useAuthorization';
import { useScreenDefinitions } from '../../../../../stores/useScreenDefinitions';
import { useTenant } from '../../../../../stores/useTenant';
import { screenReadPermission } from '../../../../../domain/services/screenDataCollection';
import { PERMISSION_SCREENS_MANAGE } from '../../../../../domain/schema/access';
import { pageMetadataOf, resolvePageContribution, visibleNavItems } from '../../../../shared/resolveUiContributions';
import { useNavContributions, usePageContributions } from '../../../../shared/useUiContributions';
import { useNavEntryResolver, useOpenNavEntry } from '../../../../shared/useNavTarget';
import { useNavBadgeCount } from '../../../../shared/useNavBadgeCount';
import { useBrand } from '../../../../shared/brand/useBrand';
import { useLabel } from '../../../../shared/i18n/useT';
import { mobileMenuEntries } from '../menuEntries';

export interface MobileMenuItem {
  key: string;
  label: string;
  icon: string;
  badge: number;
}

export interface MobileMenuViewModel {
  brandName: string;
  brandLogo: string;
  tenantName: string;
  items: MobileMenuItem[];
  /** Quem desenha as telas do escritório é quem pode pôr uma neste menu. */
  canChooseScreens: boolean;
  open: (key: string) => void;
}

export const useMobileMenuViewModel = (barPageKeys: ReadonlySet<string>): MobileMenuViewModel => {
  const { userRole } = useAuth();
  const { can, canAny } = useAuthorization();
  const { currentTenant } = useTenant();
  const { dynamicScreens } = useScreenDefinitions();
  const navContributions = useNavContributions();
  const pages = usePageContributions();
  const resolveEntry = useNavEntryResolver();
  const openEntry = useOpenNavEntry();
  const label = useLabel();
  const { name, logo } = useBrand();
  const isSystemAdmin = userRole === 'SYSTEM';

  const entries = useMemo(() => mobileMenuEntries({
    navItems: visibleNavItems(navContributions, canAny, isSystemAdmin),
    resolveEntry,
    screens: dynamicScreens.filter((screen) => screen.enabled && can(screenReadPermission(screen))),
    isMobilePage: (tabKey) => {
      const page = resolvePageContribution(pages, tabKey);
      return !!page && pageMetadataOf(page).mobile === true;
    },
    barPageKeys,
  }), [navContributions, canAny, isSystemAdmin, resolveEntry, dynamicScreens, can, pages, barPageKeys]);

  const badges = useMemo(() => entries.map((item) => item.badge), [entries]);
  const badgeCount = useNavBadgeCount(badges);

  const items = useMemo<MobileMenuItem[]>(
    () => entries.map((item) => ({
      key: item.key,
      label: label(item.label),
      icon: item.icon,
      badge: badgeCount(item.badge),
    })),
    [entries, label, badgeCount],
  );

  const open = useCallback((key: string) => {
    const item = entries.find((candidate) => candidate.key === key);
    if (item) openEntry(item.entry);
  }, [entries, openEntry]);

  return {
    brandName: name,
    brandLogo: logo,
    tenantName: currentTenant?.name ?? '',
    items,
    canChooseScreens: can(PERMISSION_SCREENS_MANAGE),
    open,
  };
};
