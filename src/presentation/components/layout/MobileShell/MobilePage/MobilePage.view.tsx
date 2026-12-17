import React from 'react';
import { ReportDefinitionContext } from '../../../../../stores/useReportDefinitions';
import type { PageComponent } from '../../../../shared/useUiContributions';
import { useMobilePageViewModel } from './MobilePage.viewmodel';
import { S } from './MobilePage.styles';

export interface MobilePageProps {
  Component: PageComponent;
  tabKey: string;
  active: boolean;
}

/**
 * Uma página que declarou caber no celular. A aba fica montada por baixo das outras, e voltar ao app relê o
 * catálogo: sem a regra de `useFreshReports`, cada volta rodaria de novo todo relatório aberto na pilha.
 */
export const MobilePage: React.FC<MobilePageProps> = ({ Component, tabKey, active }) => {
  const vm = useMobilePageViewModel(active);

  return (
    <ReportDefinitionContext.Provider value={vm.reports}>
      <S.Scroll><Component tabKey={tabKey} /></S.Scroll>
    </ReportDefinitionContext.Provider>
  );
};
