import React from 'react';
import { Button } from '../../ui/Button';
import { InfoBanner } from '../../ui/InfoBanner';
import { useInstallAppBannerViewModel } from './InstallAppBanner.viewmodel';
import { S } from './InstallAppBanner.styles';

/** O convite para instalar o app no telefone (#155). Não ocupa espaço onde não há o que oferecer. */
export const InstallAppBanner: React.FC = () => {
  const vm = useInstallAppBannerViewModel();
  if (!vm.visible) return null;

  return (
    <S.Wrapper>
      <InfoBanner variant="info" message={vm.message} />
      <S.Actions>
        <Button variant="ghost" size="sm" onClick={vm.dismiss}>{vm.dismissLabel}</Button>
        {vm.installLabel && <Button size="sm" onClick={vm.install}>{vm.installLabel}</Button>}
      </S.Actions>
    </S.Wrapper>
  );
};
