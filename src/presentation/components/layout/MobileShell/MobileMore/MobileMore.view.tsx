import React from 'react';
import { RiArrowRightSLine, RiCheckLine, RiComputerLine, RiLogoutBoxRLine } from 'react-icons/ri';
import { Spinner } from '../../../ui/Spinner';
import { UserAvatar } from '../../../ui/UserAvatar';
import { WorkingContainerSelector } from '../../WorkingContainerSelector';
import { useT } from '../../../../shared/i18n/useT';
import { useMobileMoreViewModel } from './MobileMore.viewmodel';
import { S } from './MobileMore.styles';

/** O que no computador mora na barra do alto e no menu do usuário: conta, escritório, versão e saída. */
export const MobileMore: React.FC = () => {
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
