import React from 'react';
import { RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiComputerLine, RiLogoutBoxRLine, RiPaletteLine } from 'react-icons/ri';
import { Spinner } from '../../../ui/Spinner';
import { UserAvatar } from '../../../ui/UserAvatar';
import { WorkingContainerSelector } from '../../WorkingContainerSelector';
import { useT } from '../../../../shared/i18n/useT';
import { getScreenIcon } from '../../../../shared/screenIcons';
import type { SurfaceSlotDescriptor } from '../../../../shared/settings/useSettingsCatalog';
import { useMobileMoreViewModel } from './MobileMore.viewmodel';
import { S } from './MobileMore.styles';

export interface MobileMoreProps {
  /** Os painéis do dock prontos para o celular que não couberam na barra de baixo. */
  panels: SurfaceSlotDescriptor[];
  onOpenPanel: (key: string) => void;
}

/** O que no computador mora na barra do alto e no menu do usuário: conta, escritório, versão e saída. */
export const MobileMore: React.FC<MobileMoreProps> = ({ panels, onOpenPanel }) => {
  const t = useT('core.ui');
  const vm = useMobileMoreViewModel();

  return (
    <S.Page>
      <S.Card>
        <S.Row type="button" onClick={vm.openProfile}>
          <UserAvatar src={vm.photoURL} name={vm.name} size={44} />
          <S.Person>
            <S.Name>{vm.name}</S.Name>
            <S.Muted>{vm.email}</S.Muted>
          </S.Person>
          <RiArrowRightSLine size={20} />
        </S.Row>
      </S.Card>

      {vm.tenants.length > 0 && (
        <section>
          <S.SectionTitle>{t('phone.more.organization')}</S.SectionTitle>
          <S.Card>
            {vm.tenants.map((tenant) => (
              <S.Row
                key={tenant.id}
                type="button"
                aria-pressed={tenant.current}
                disabled={vm.switching}
                onClick={() => vm.selectTenant(tenant.id)}
              >
                <S.Label>{tenant.name}</S.Label>
                {tenant.current && (vm.switching ? <Spinner size={18} /> : <S.Check><RiCheckLine size={20} /></S.Check>)}
              </S.Row>
            ))}
          </S.Card>
        </section>
      )}

      {vm.containerLabel !== null && (
        <section>
          <S.SectionTitle>{vm.containerLabel}</S.SectionTitle>
          <WorkingContainerSelector />
        </section>
      )}

      <section>
        <S.SectionTitle>{t('menu.appearance')}</S.SectionTitle>
        <S.Card>
          <S.Row type="button" aria-expanded={vm.themesOpen} onClick={vm.toggleThemes}>
            <RiPaletteLine size={20} />
            <S.Label>{vm.themeLabel}</S.Label>
            {vm.themesOpen ? <RiArrowDownSLine size={20} /> : <RiArrowRightSLine size={20} />}
          </S.Row>
          {vm.themesOpen && vm.themeOptions.map((option) => (
            <S.Row key={option.id} type="button" aria-pressed={option.chosen} onClick={() => vm.selectTheme(option.id)}>
              <S.Swatch $background={option.backgroundColor} $primary={option.primaryColor} />
              <S.Label>{option.label}</S.Label>
              {option.chosen && <S.Check><RiCheckLine size={20} /></S.Check>}
            </S.Row>
          ))}
        </S.Card>
      </section>

      {panels.length > 0 && (
        <S.Card>
          {panels.map((panel) => (
            <S.Row key={panel.key} type="button" onClick={() => onOpenPanel(panel.key)}>
              {getScreenIcon(panel.icon ?? 'sparkling', 20)}
              <S.Label>{panel.title}</S.Label>
              <RiArrowRightSLine size={20} />
            </S.Row>
          ))}
        </S.Card>
      )}

      <S.Card>
        <S.Row type="button" onClick={vm.openFullVersion}>
          <RiComputerLine size={20} />
          <S.Label>{t('phone.more.full-version')}</S.Label>
        </S.Row>
        <S.Row type="button" onClick={vm.signOut}>
          <RiLogoutBoxRLine size={20} />
          <S.Label>{t('command.system.signout')}</S.Label>
        </S.Row>
      </S.Card>
      <S.Muted>{t('phone.more.full-version.hint')}</S.Muted>
    </S.Page>
  );
};
