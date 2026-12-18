import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { WorkspaceContext, useWorkspace } from './useWorkspace';
import type { WorkspaceContextValue } from './useWorkspace';
import { WorkspaceDeviceContext } from './useWorkspaceDevice';
import { pushMobileTab, readMobileHistory, replaceMobileTab } from './mobileNavigation';
import { MOBILE_PATH, isMobilePath, mobileTabPath, parseMobilePath } from '../shared/constants/mobilePaths';

const PANEL_ID = 'phone';
const nothing = (): void => undefined;

/**
 * O espaço de trabalho NO CELULAR: abrir uma aba vira navegar para o endereço dela. Nas rotas `/m`, este
 * provider responde no lugar do `WorkspaceStore`, e é por isso que tudo que abre registro, link ou item de
 * menu (`useOpenRecord`, `useOpenLink`, o sino, as tarefas) funciona lá sem saber que existe uma casca
 * móvel — e que o botão voltar do aparelho funciona de graça.
 *
 * Fica logo abaixo do `WorkspaceStoreProvider`, e não dentro da casca, porque há quem abra aba de fora
 * dela: o `startup` de uma extensão, por exemplo. Fora de `/m` ele repassa o store como está.
 */
export const MobileWorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const desktop = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [titles, setTitles] = useState<Record<string, string>>({});

  const active = isMobilePath(location.pathname);
  const current = parseMobilePath(location.pathname);
  const currentKey = active && current.kind === 'tab' ? current.tabKey : null;
  const overPanel = active && current.kind === 'panel';
  const { stack, depth } = useMemo(() => readMobileHistory(location.state), [location.state]);

  // A navegação já pedida e ainda não desenhada. Fechar a aba atual logo depois de abrir outra é o que o
  // salvar e o excluir fazem, e voltar ali desfaria a abertura.
  const pendingRef = useRef(false);
  // A ordem inversa — fechar e, no mesmo gesto, abrir — é a do formulário que acabou de criar (#165). Voltar
  // é assíncrono e empilhar não: a volta cairia sobre a entrada nova e devolveria a pessoa ao formulário.
  // Por isso o fechar espera o fim do gesto, e a abertura que chega antes o transforma numa TROCA.
  const closingRef = useRef(false);
  useEffect(() => {
    pendingRef.current = false;
  }, [location]);

  const leave = useCallback(() => {
    if (depth > 0) navigate(-1);
    else navigate(MOBILE_PATH, { replace: true });
  }, [depth, navigate]);

  const openTab = useCallback((key: string) => {
    if (!key || key === currentKey) return;
    pendingRef.current = true;
    if (closingRef.current && currentKey !== null) {
      closingRef.current = false;
      const below = stack.filter((existing) => existing !== currentKey);
      // O destino é a tela de baixo (o pai que abriu o formulário): voltar a ela, sem duplicá-la no histórico.
      if (depth > 0 && below[below.length - 1] === key) navigate(-1);
      else navigate(mobileTabPath(key), { replace: true, state: { stack: replaceMobileTab(stack, currentKey, key), depth } });
      return;
    }
    navigate(mobileTabPath(key), { state: { stack: pushMobileTab(stack, key), depth: depth + 1 } });
  }, [navigate, currentKey, stack, depth]);

  const openTabs = useCallback((keys: string[]) => {
    if (keys.length > 0) openTab(keys[0]);
  }, [openTab]);

  const closeTab = useCallback((key: string) => {
    if (key !== currentKey || pendingRef.current || closingRef.current) return;
    closingRef.current = true;
    queueMicrotask(() => {
      if (!closingRef.current) return;
      closingRef.current = false;
      leave();
    });
  }, [currentKey, leave]);

  const setTabTitle = useCallback((key: string, title: string) => {
    setTitles((previous) => (previous[key] === title ? previous : { ...previous, [key]: title }));
  }, []);

  const phone = useMemo<WorkspaceContextValue>(() => {
    // Um painel cobre a aba sem fechá-la: ela segue montada por baixo, e é dela que o assistente fala.
    const tabKeys = currentKey !== null ? pushMobileTab(stack, currentKey) : overPanel ? stack : [];
    return {
      panels: { [PANEL_ID]: { id: PANEL_ID, tabKeys, activeTabKey: currentKey } },
      layout: { type: 'panel', panelId: PANEL_ID },
      activePanelId: PANEL_ID,
      tabTitleOverrides: titles,
      // A sessão de abas é do computador: aqui quem lembra o caminho é o histórico do navegador.
      hydrated: true,
      openTab,
      openTabs,
      closeTab,
      closeOtherTabs: nothing,
      activateTab: openTab,
      setActivePanelId: nothing,
      closePanel: nothing,
      splitPanel: nothing,
      updateSplitRatio: nothing,
      setTabTitle,
      loadSavedSession: () => null,
      hydrate: nothing,
      setPersist: nothing,
    };
  }, [currentKey, overPanel, stack, titles, openTab, openTabs, closeTab, setTabTitle]);

  return (
    <WorkspaceDeviceContext.Provider value={active ? 'phone' : 'desktop'}>
      <WorkspaceContext.Provider value={active ? phone : desktop}>
        {children}
      </WorkspaceContext.Provider>
    </WorkspaceDeviceContext.Provider>
  );
};
