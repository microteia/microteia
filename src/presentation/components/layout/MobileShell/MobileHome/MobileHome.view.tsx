import React from 'react';
import { RiRefreshLine } from 'react-icons/ri';
import { MOBILE_HOME_SURFACE } from '../../../../../domain/schema/ui/uiExtensionPoints';
import { ReportDefinitionContext } from '../../../../../stores/useReportDefinitions';
import { WidgetSurface } from '../../../ui/WidgetSurface';
import { useMobileHomeViewModel } from './MobileHome.viewmodel';
import { S } from './MobileHome.styles';

/** Os widgets da tela inicial do celular (#163), um por linha, com a hora dos números e o gesto de atualizar. */
export const MobileHome: React.FC<{ active: boolean }> = ({ active }) => {
  const vm = useMobileHomeViewModel(active);

  return (
    <S.Section>
      <ReportDefinitionContext.Provider value={vm.reports}>
        <WidgetSurface surface={MOBILE_HOME_SURFACE} singleColumn />
      </ReportDefinitionContext.Provider>
      {vm.updatedAt && (
        <S.Updated>
          {vm.updatedAt}
          <S.Refresh type="button" onClick={vm.refresh}>
            <RiRefreshLine size={16} />
            {vm.refreshLabel}
          </S.Refresh>
        </S.Updated>
      )}
    </S.Section>
  );
};
