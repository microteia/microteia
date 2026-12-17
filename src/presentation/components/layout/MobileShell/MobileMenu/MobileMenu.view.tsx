import React from 'react';
import { RiArrowRightSLine, RiSmartphoneLine } from 'react-icons/ri';
import { getScreenIcon } from '../../../../shared/screenIcons';
import { useT } from '../../../../shared/i18n/useT';
import { MobileHome } from '../MobileHome';
import { useMobileMenuViewModel } from './MobileMenu.viewmodel';
import type { MobileMenuProps } from './MobileMenu.viewmodel';
import { S } from './MobileMenu.styles';

/**
 * A entrada do app no celular: os widgets que as extensões põem ali (#163) e as telas escolhidas para ele, com os
 * selos do menu do computador.
 */
export const MobileMenu: React.FC<MobileMenuProps> = (props) => {
  const t = useT('core.ui');
  const vm = useMobileMenuViewModel(props);

  return (
    <S.Page>
      <S.Brand>
        <S.Logo src={vm.brandLogo} alt="" />
        <S.BrandText>
          <S.BrandName>{vm.brandName}</S.BrandName>
          <S.Tenant>{vm.tenantName}</S.Tenant>
        </S.BrandText>
      </S.Brand>

      {vm.showsHome && <MobileHome key={vm.tenantId} active={props.active} />}

      {vm.items.length === 0 && !props.hasHomeWidgets && (
        <S.Empty>
          <S.EmptyIcon><RiSmartphoneLine /></S.EmptyIcon>
          <S.EmptyTitle>{t('phone.menu.empty')}</S.EmptyTitle>
          <span>{t(vm.canChooseScreens ? 'phone.menu.empty.choose' : 'phone.menu.empty.ask')}</span>
        </S.Empty>
      )}
      {vm.items.length > 0 && (
        <S.List>
          {vm.items.map((item) => (
            <S.Item key={item.key} type="button" onClick={() => vm.open(item.key)}>
              <S.ItemIcon>{getScreenIcon(item.icon, 22)}</S.ItemIcon>
              <S.ItemLabel>{item.label}</S.ItemLabel>
              {item.badge > 0 && <S.Count>{item.badge}</S.Count>}
              <S.Chevron><RiArrowRightSLine size={20} /></S.Chevron>
            </S.Item>
          ))}
        </S.List>
      )}
    </S.Page>
  );
};
