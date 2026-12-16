import React from 'react';
import { Button } from '../../ui/Button';
import { useT } from '../../../shared/i18n/useT';
import { usePhoneVersionBannerViewModel } from './PhoneVersionBanner.viewmodel';
import { S } from './PhoneVersionBanner.styles';

/** A volta para a versão de celular, no telefone de quem abriu a completa. */
export const PhoneVersionBanner: React.FC = () => {
  const t = useT('core.ui');
  const vm = usePhoneVersionBannerViewModel();
  if (!vm.visible) return null;
  return (
    <S.Wrapper>
      <Button size="sm" variant="secondary" onClick={vm.openPhoneVersion}>{t('phone.version.back')}</Button>
    </S.Wrapper>
  );
};
