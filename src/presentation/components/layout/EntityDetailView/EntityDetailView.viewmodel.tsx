import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export interface EntityDetailViewModelInput {
  activeTab: string;
  isNew: boolean;
  showNotesTab: boolean;
  showDocsTab: boolean;
  extraTabCount: number;
}

export interface EntityDetailViewModel {
  /** Só o registro salvo tem abas, e só quando há alguma além de Dados. */
  showTabBar: boolean;
  tabBarRef: RefObject<HTMLDivElement | null>;
}

/**
 * A barra de abas do detalhe ROLA na horizontal (#82). Cada extensão pode somar abas à mesma tela — telas
 * filhas e `ui.tab` em `record:<sourceId>` —, e a soma não cabe em janela nenhuma de antemão: cortar o
 * excedente deixava a aba fora de alcance, e a única saída era desligar outras em Configurações.
 */
export const useEntityDetailViewModel = ({
  activeTab,
  isNew,
  showNotesTab,
  showDocsTab,
  extraTabCount,
}: EntityDetailViewModelInput): EntityDetailViewModel => {
  const tabBarRef = useRef<HTMLDivElement>(null);
  const showTabBar = !isNew && (showNotesTab || showDocsTab || extraTabCount > 0);

  // A aba ativa pode chegar de fora — restaurada, ou aberta por link — já além da borda.
  useEffect(() => {
    if (!showTabBar) return;
    tabBarRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [showTabBar, activeTab]);

  // A roda comum de um mouse só rola na vertical, e a barra não tem para onde ir nesse eixo: sem isso, só o
  // trackpad e o shift+roda alcançariam as últimas abas.
  useEffect(() => {
    const bar = tabBarRef.current;
    if (!showTabBar || !bar) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (bar.scrollWidth <= bar.clientWidth) return;
      bar.scrollLeft += event.deltaY;
      event.preventDefault();
    };
    bar.addEventListener('wheel', onWheel, { passive: false });
    return () => bar.removeEventListener('wheel', onWheel);
  }, [showTabBar]);

  return { showTabBar, tabBarRef };
};
