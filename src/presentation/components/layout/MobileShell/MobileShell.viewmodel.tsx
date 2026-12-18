import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useScreenDefinitions } from '../../../../stores/useScreenDefinitions';
import { useTenant } from '../../../../stores/useTenant';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { useWorkspaceDock } from '../../../../stores/useWorkspaceDock';
import { readMobileHistory, replaceMobileTab } from '../../../../stores/mobileNavigation';
import { NOTIFICATIONS_PAGE_KEY } from '../../../../domain/schema/notifications';
import { WORKFLOW_TASKS_PAGE_KEY } from '../../../../domain/schema/workflowTask';
import { MOBILE_MORE_PATH, MOBILE_PATH, mobilePanelPath, mobileTabPath, parseMobilePath } from '../../../../shared/constants/mobilePaths';
import { parseDynamicTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import { usePageContributions, useResolvePage } from '../../../shared/useUiContributions';
import type { PageComponent } from '../../../shared/useUiContributions';
import { pageMetadataOf, resolvePageContribution } from '../../../shared/resolveUiContributions';
import { usePortalOnlyRedirect, useWorkspaceReady } from '../../../shared/useWorkspaceReady';
import { usePhoneViewport } from '../../../shared/phoneDialog';
import { useDockPanels } from '../../../shared/useDockPanels';
import type { SurfaceSlotDescriptor } from '../../../shared/settings/useSettingsCatalog';
import { MOBILE_HOME_SURFACE } from '../../../../domain/schema/ui/uiExtensionPoints';
import { useWidgetSurfaceViewModel } from '../../ui/WidgetSurface/WidgetSurface.viewmodel';
import { mountDockPanels } from '../WorkspaceDock/WorkspaceDock.viewmodel';
import type { MountedDockPanel } from '../WorkspaceDock/WorkspaceDock.viewmodel';
import { useTenantLink } from '../../../shared/useTenantLink';
import { useUnreadNotifications } from '../../../shared/useUnreadNotifications';
import { useLabel, useT } from '../../../shared/i18n/useT';
import { useNewRecordTitle } from '../../../shared/entityScreen/useNewRecordTitle';
import { resolveMobileTarget } from './shellTarget';
import type { MobileTarget } from './shellTarget';

export type MobileBarKey = 'menu' | 'tasks' | 'panel' | 'notifications' | 'more';

export interface MobileBarItem {
  key: MobileBarKey;
  label: string;
  active: boolean;
  /** Texto do selo. Vazio = sem selo. */
  badge: string;
  /** O ícone declarado pelo painel que ocupa o lugar; os outros têm o da casca. */
  icon?: string;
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
  view: 'menu' | 'more' | 'tab' | 'panel';
  /** O título do alto da tela, ou `null` onde o conteúdo já traz o dele. */
  title: string | null;
  goBack: (() => void) | null;
  panes: MobilePane[];
  /** Os painéis do dock já abertos nesta sessão, e o da vez. Continuam montados por baixo das telas. */
  panels: MountedDockPanel[];
  activePanel: SurfaceSlotDescriptor | null;
  /** Os painéis que não couberam na barra, para o "Mais". */
  morePanels: SurfaceSlotDescriptor[];
  openPanel: (key: string) => void;
  /** A pessoa está escrevendo num painel: a tela se prende à parte que o teclado deixa à vista. */
  typing: boolean;
  bar: MobileBarItem[];
  barPageKeys: ReadonlySet<string>;
  /** A primeira tela traz widgets além das telas: a barra a chama de "Início". */
  hasHomeWidgets: boolean;
  openBarItem: (key: MobileBarKey) => void;
}

const BAR_PAGES: readonly { key: MobileBarKey; tabKey: string }[] = [
  { key: 'tasks', tabKey: WORKFLOW_TASKS_PAGE_KEY },
  { key: 'notifications', tabKey: NOTIFICATIONS_PAGE_KEY },
];

export const useMobileShellViewModel = (): MobileShellViewModel => {
  usePortalOnlyRedirect();
  const keyboardOpen = usePhoneViewport();
  const { initError, currentTenant } = useTenant();
  const { everOpened, open: openDockPanel } = useWorkspaceDock();
  const dockPanels = useDockPanels();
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
  const newRecordTitle = useNewRecordTitle();
  const t = useT('core.ui');

  const tenantId = currentTenant?.id ?? '';
  const loaded = workspaceReady && screensLoaded && !switchingTenant;
  // Pronta uma vez neste escritório, a casca não volta atrás: o que é relido com ela aberta (a confiança de
  // uma extensão atualizada, os perfis) apagaria a tela inteira, e com ela a conversa e a rolagem da lista.
  const [readyTenantId, setReadyTenantId] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- trava de uma via: registra que este escritório já carregou
    if (loaded && tenantId) setReadyTenantId(tenantId);
  }, [loaded, tenantId]);
  const ready = loaded || (!switchingTenant && tenantId !== '' && readyTenantId === tenantId);
  const { pathname, state } = location;
  const target = useMemo(() => parseMobilePath(pathname), [pathname]);
  const view = target.kind;
  const panelKey = target.kind === 'panel' ? target.panelKey : null;
  const { tabKeys, activeTabKey } = panels[activePanelId];
  const history = useMemo(() => readMobileHistory(state), [state]);

  const barPages = useMemo(() => BAR_PAGES.filter(({ tabKey }) => {
    const page = resolvePageContribution(pages, tabKey);
    return !!page && pageMetadataOf(page).mobile === true;
  }), [pages]);
  const barPageKeys = useMemo(() => new Set(barPages.map((page) => page.tabKey)), [barPages]);

  // O primeiro painel que se declarou pronto para o celular fica no centro da barra; os outros, em "Mais".
  const phonePanels = useMemo(() => dockPanels.filter((panel) => panel.mobile === true), [dockPanels]);
  const barPanel = phonePanels[0] ?? null;
  const activePanel = useMemo(
    () => phonePanels.find((panel) => panel.key === panelKey) ?? null,
    [phonePanels, panelKey],
  );
  useEffect(() => {
    if (panelKey) openDockPanel(panelKey);
  }, [panelKey, openDockPanel]);
  const mountedPanels = useMemo(
    () => (everOpened ? mountDockPanels(phonePanels, tenantId) : []),
    [everOpened, phonePanels, tenantId],
  );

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
    // Aberto do zero pela barra, o painel dispensa o título: a barra já diz qual é. Por cima de uma tela,
    // o alto traz a volta até ela — o iPhone instalado não tem botão voltar.
    if (view === 'panel') {
      if (!activePanel) return '';
      return activePanel === barPanel && tabKeys.length === 0 ? null : activePanel.title;
    }
    if (view !== 'tab' || !activeTabKey || barPageKeys.has(activeTabKey)) return null;
    if (activeTarget?.kind === 'page') {
      return tabTitleOverrides[activeTabKey] || label(resolvePage(activeTabKey)?.metadata.title);
    }
    // O registro traz o próprio nome no conteúdo, inteiro: aqui vai o da tela, que diz o que ele é.
    const dynamic = parseDynamicTabKey(activeTabKey);
    const screen = dynamic && dynamicScreens.find((candidate) => candidate.id === dynamic.screenKey);
    if (!screen) return '';
    if (dynamic.kind === 'new') return newRecordTitle(screen);
    return label(dynamic.kind === 'list' ? screen.titlePlural : screen.titleSingular);
  }, [view, activePanel, barPanel, tabKeys, activeTabKey, barPageKeys, tabTitleOverrides, activeTarget, resolvePage, dynamicScreens, label, t, newRecordTitle]);

  const goBack = useCallback(() => {
    if (history.depth > 0) navigate(-1);
    else navigate(MOBILE_PATH, { replace: true });
  }, [history.depth, navigate]);

  // A pilha segue inteira: o painel fala da tela que estava aberta, e voltar a encontra como estava.
  const openPanel = useCallback((key: string) => {
    const path = mobilePanelPath(key);
    if (path !== pathname) navigate(path, { state: { stack: tabKeys, depth: history.depth + 1 } });
  }, [navigate, pathname, tabKeys, history.depth]);

  const openBarItem = useCallback((key: MobileBarKey) => {
    if (key === 'panel') {
      if (barPanel) openPanel(barPanel.key);
      return;
    }
    const page = BAR_PAGES.find((candidate) => candidate.key === key);
    const path = page ? mobileTabPath(page.tabKey) : key === 'more' ? MOBILE_MORE_PATH : MOBILE_PATH;
    if (path === pathname) return;
    navigate(path, { state: { stack: page ? [page.tabKey] : [], depth: history.depth + 1 } });
  }, [navigate, pathname, history.depth, barPanel, openPanel]);

  const activeBarKey: MobileBarKey = view === 'more' || (view === 'panel' && activePanel !== barPanel)
    ? 'more'
    : view === 'panel' ? 'panel'
    : barPages.find((page) => page.tabKey === activeTabKey)?.key ?? 'menu';

  const hasHomeWidgets = useWidgetSurfaceViewModel(MOBILE_HOME_SURFACE).slots.length > 0;
  const bar = useMemo<MobileBarItem[]>(() => [
    { key: 'menu', label: t(hasHomeWidgets ? 'phone.bar.home' : 'phone.bar.menu'), active: activeBarKey === 'menu', badge: '' },
    ...barPages.filter(({ key }) => key === 'tasks').map(({ key }): MobileBarItem => (
      { key, label: t('phone.bar.tasks'), active: activeBarKey === key, badge: '' }
    )),
    ...(barPanel ? [{
      key: 'panel' as const,
      label: barPanel.shortTitle ?? barPanel.title,
      active: activeBarKey === 'panel',
      badge: '',
      icon: barPanel.icon ?? 'sparkling',
    }] : []),
    ...barPages.filter(({ key }) => key === 'notifications').map(({ key }): MobileBarItem => (
      { key, label: t('phone.bar.notifications'), active: activeBarKey === key, badge: unread.count > 0 ? unread.label : '' }
    )),
    { key: 'more', label: t('phone.bar.more'), active: activeBarKey === 'more', badge: '' },
  ], [t, hasHomeWidgets, barPages, barPanel, activeBarKey, unread.count, unread.label]);

  return {
    ready,
    initError,
    view,
    title,
    goBack: (view === 'tab' || view === 'panel') && title !== null ? goBack : null,
    panes,
    panels: mountedPanels,
    activePanel,
    morePanels: useMemo(() => phonePanels.slice(1), [phonePanels]),
    openPanel,
    typing: view === 'panel' && keyboardOpen,
    bar,
    barPageKeys,
    hasHomeWidgets,
    openBarItem,
  };
};

export type MobileBarIcons = Record<Exclude<MobileBarKey, 'panel'> | 'home', React.ReactNode>;
