import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { useOpenableReports } from '../../../../shared/report/useOpenableReports';
import { REPORTS_PAGE_KEY } from '../../../../../shared/constants/reportKeys';
import { useBrand } from '../../../../shared/brand/useBrand';
import { useLabel } from '../../../../shared/i18n/useT';
import { mobileMenuEntries } from '../menuEntries';

export interface MobileMenuItem {
  key: string;
  label: string;
  icon: string;
  badge: number;
}

export interface MobileMenuProps {
  barPageKeys: ReadonlySet<string>;
  /** A tela inicial é a que está à vista, e não um registro ou um painel por cima dela. */
  active: boolean;
  hasHomeWidgets: boolean;
}

export interface MobileMenuViewModel {
  tenantId: string;
  /** Já foi vista nesta sessão: aberto por um aviso, o app não busca os números de uma tela que ninguém viu. */
  showsHome: boolean;
  brandName: string;
  brandLogo: string;
  tenantName: string;
  items: MobileMenuItem[];
  /** Quem desenha as telas do escritório é quem pode pôr uma neste menu. */
  canChooseScreens: boolean;
  open: (key: string) => void;
}

export const useMobileMenuViewModel = ({ barPageKeys, active, hasHomeWidgets }: MobileMenuProps): MobileMenuViewModel => {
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
  // A página dos relatórios abre para qualquer um: sem nenhum que a pessoa possa abrir, seria uma porta para o vazio.
  const hasReports = useOpenableReports().length > 0;

  const entries = useMemo(() => mobileMenuEntries({
    navItems: visibleNavItems(navContributions, canAny, isSystemAdmin),
    resolveEntry,
    screens: dynamicScreens.filter((screen) => screen.enabled && can(screenReadPermission(screen))),
    isMobilePage: (tabKey) => {
      if (tabKey === REPORTS_PAGE_KEY && !hasReports) return false;
      const page = resolvePageContribution(pages, tabKey);
      return !!page && pageMetadataOf(page).mobile === true;
    },
    barPageKeys,
  }), [navContributions, canAny, isSystemAdmin, resolveEntry, dynamicScreens, can, pages, barPageKeys, hasReports]);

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

  const [seen, setSeen] = useState(active);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- trava de uma via: registra que a tela já foi vista
    if (active) setSeen(true);
  }, [active]);

  return {
    tenantId: currentTenant?.id ?? '',
    showsHome: hasHomeWidgets && seen,
    brandName: name,
    brandLogo: logo,
    tenantName: currentTenant?.name ?? '',
    items,
    canChooseScreens: can(PERMISSION_SCREENS_MANAGE),
    open,
  };
};
