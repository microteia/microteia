import type React from 'react';
import { useCallback, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useScreenDefinitions } from '../../../../stores/useScreenDefinitions';
import { useTenant } from '../../../../stores/useTenant';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { readMobileHistory, replaceMobileTab } from '../../../../stores/mobileNavigation';
import { NOTIFICATIONS_PAGE_KEY } from '../../../../domain/schema/notifications';
import { WORKFLOW_TASKS_PAGE_KEY } from '../../../../domain/schema/workflowTask';
import { MOBILE_MORE_PATH, MOBILE_PATH, mobileTabPath, parseMobilePath } from '../../../../shared/constants/mobilePaths';
import { parseDynamicTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import { usePageContributions, useResolvePage } from '../../../shared/useUiContributions';
import type { PageComponent } from '../../../shared/useUiContributions';
import { pageMetadataOf, resolvePageContribution } from '../../../shared/resolveUiContributions';
import { usePortalOnlyRedirect, useWorkspaceReady } from '../../../shared/useWorkspaceReady';
import { usePhoneViewport } from '../../../shared/phoneDialog';
import { useTenantLink } from '../../../shared/useTenantLink';
import { useUnreadNotifications } from '../../../shared/useUnreadNotifications';
import { useLabel, useT } from '../../../shared/i18n/useT';
import { resolveMobileTarget } from './shellTarget';
import type { MobileTarget } from './shellTarget';

export type MobileBarKey = 'menu' | 'tasks' | 'notifications' | 'more';

export interface MobileBarItem {
  key: MobileBarKey;
  label: string;
  active: boolean;
  /** Texto do selo. Vazio = sem selo. */
  badge: string;
}

export interface MobilePane {
  tabKey: string;
  active: boolean;
  kind: MobileTarget['kind'];
  Component?: PageComponent;
}

export interface MobileShellViewModel {
  /** As telas, as extensões e as permissões do escritório já chegaram. */
  ready: boolean;
  initError: string | null;
  view: 'menu' | 'more' | 'tab';
  /** O título do alto da tela, ou `null` onde o conteúdo já traz o dele. */
  title: string | null;
  goBack: (() => void) | null;
  panes: MobilePane[];
  bar: MobileBarItem[];
  barPageKeys: ReadonlySet<string>;
  openBarItem: (key: MobileBarKey) => void;
}

const BAR_PAGES: readonly { key: MobileBarKey; tabKey: string }[] = [
  { key: 'tasks', tabKey: WORKFLOW_TASKS_PAGE_KEY },
  { key: 'notifications', tabKey: NOTIFICATIONS_PAGE_KEY },
];

export const useMobileShellViewModel = (): MobileShellViewModel => {
  usePortalOnlyRedirect();
  usePhoneViewport();
  const { initError } = useTenant();
  const { dynamicScreens, isLoaded: screensLoaded } = useScreenDefinitions();
  const { panels, activePanelId, tabTitleOverrides } = useWorkspace();
  const pages = usePageContributions();
  const resolvePage = useResolvePage();
  const workspaceReady = useWorkspaceReady();
  const { linkTenant, switchingTenant } = useTenantLink();
  const unread = useUnreadNotifications();
  const location = useLocation();
  const navigate = useNavigate();
  const label = useLabel();
  const t = useT('core.ui');

  const ready = workspaceReady && screensLoaded && !switchingTenant;
  const { pathname, state } = location;
  const view = parseMobilePath(pathname).kind;
  const { tabKeys, activeTabKey } = panels[activePanelId];
  const history = useMemo(() => readMobileHistory(state), [state]);

  const barPages = useMemo(() => BAR_PAGES.filter(({ tabKey }) => {
    const page = resolvePageContribution(pages, tabKey);
    return !!page && pageMetadataOf(page).mobile === true;
  }), [pages]);
  const barPageKeys = useMemo(() => new Set(barPages.map((page) => page.tabKey)), [barPages]);

  // O escritório do link já valeu: guardá-lo no endereço faria o voltar trocar de escritório outra vez.
  useEffect(() => {
    if (linkTenant && !switchingTenant) navigate(pathname, { replace: true, state });
  }, [linkTenant, switchingTenant, navigate, pathname, state]);

  const activeTarget = useMemo(
    () => (activeTabKey ? resolveMobileTarget(activeTabKey, pages, dynamicScreens) : null),
    [activeTabKey, pages, dynamicScreens],
  );
  const canonicalKey = activeTarget?.kind === 'redirect' ? activeTarget.tabKey : null;
  useEffect(() => {
    if (!ready || !canonicalKey || !activeTabKey) return;
    navigate(mobileTabPath(canonicalKey), {
      replace: true,
      state: { stack: replaceMobileTab(history.stack, activeTabKey, canonicalKey), depth: history.depth },
    });
  }, [ready, canonicalKey, activeTabKey, history, navigate]);

  const panes = useMemo<MobilePane[]>(() => tabKeys.map((tabKey) => {
    const { kind } = resolveMobileTarget(tabKey, pages, dynamicScreens);
    return {
      tabKey,
      active: tabKey === activeTabKey,
      kind,
      ...(kind === 'page' ? { Component: resolvePage(tabKey)?.Component } : {}),
    };
  }), [tabKeys, activeTabKey, pages, dynamicScreens, resolvePage]);

  const title = useMemo(() => {
    if (view === 'more') return t('phone.bar.more');
    if (view !== 'tab' || !activeTabKey || barPageKeys.has(activeTabKey)) return null;
    if (activeTarget?.kind === 'page') {
      return tabTitleOverrides[activeTabKey] || label(resolvePage(activeTabKey)?.metadata.title);
    }
    // O registro traz o próprio nome no conteúdo, inteiro: aqui vai o da tela, que diz o que ele é.
    const dynamic = parseDynamicTabKey(activeTabKey);
    const screen = dynamic && dynamicScreens.find((candidate) => candidate.id === dynamic.screenKey);
    if (!screen) return '';
    return label(dynamic.kind === 'list' ? screen.titlePlural : screen.titleSingular);
  }, [view, activeTabKey, barPageKeys, tabTitleOverrides, activeTarget, resolvePage, dynamicScreens, label, t]);

  const goBack = useCallback(() => {
    if (history.depth > 0) navigate(-1);
    else navigate(MOBILE_PATH, { replace: true });
  }, [history.depth, navigate]);

  const openBarItem = useCallback((key: MobileBarKey) => {
    const page = BAR_PAGES.find((candidate) => candidate.key === key);
    const path = page ? mobileTabPath(page.tabKey) : key === 'more' ? MOBILE_MORE_PATH : MOBILE_PATH;
    if (path === pathname) return;
    navigate(path, { state: { stack: page ? [page.tabKey] : [], depth: history.depth + 1 } });
  }, [navigate, pathname, history.depth]);

  const activeBarKey: MobileBarKey = view === 'more'
    ? 'more'
    : barPages.find((page) => page.tabKey === activeTabKey)?.key ?? 'menu';

  const bar = useMemo<MobileBarItem[]>(() => [
    { key: 'menu', label: t('phone.bar.menu'), active: activeBarKey === 'menu', badge: '' },
    ...barPages.map(({ key }): MobileBarItem => ({
      key,
      label: t(key === 'tasks' ? 'phone.bar.tasks' : 'phone.bar.notifications'),
      active: activeBarKey === key,
      badge: key === 'notifications' && unread.count > 0 ? unread.label : '',
    })),
    { key: 'more', label: t('phone.bar.more'), active: activeBarKey === 'more', badge: '' },
  ], [t, barPages, activeBarKey, unread.count, unread.label]);

  return {
    ready,
    initError,
    view,
    title,
    goBack: view === 'tab' && title !== null ? goBack : null,
    panes,
    bar,
    barPageKeys,
    openBarItem,
  };
};

export type MobileBarIcons = Record<MobileBarKey, React.ReactNode>;
