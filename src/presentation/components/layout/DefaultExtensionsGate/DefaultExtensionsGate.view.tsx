import React from 'react';
import { RiPuzzle2Line } from 'react-icons/ri';
import { useDefaultExtensionsGateViewModel, type DefaultExtensionsGateViewModel } from './DefaultExtensionsGate.viewmodel';
import { S } from './DefaultExtensionsGate.styles';
import { Button } from '../../ui/Button';
import { Spinner } from '../../ui/Spinner';
import { useT } from '../../../shared/i18n/useT';
import { PackageLocaleProvider } from '../../../shared/i18n/PackageLocaleProvider';

/**
 * A primeira entrada de um escritório novo que recebe extensões padrão: a pessoa espera, vendo o que
 * está sendo instalado, em vez de cair numa tela que ainda está se montando.
 */
export const DefaultExtensionsGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const vm = useDefaultExtensionsGateViewModel();

  if (!vm.active) return <>{children}</>;

  return (
    <PackageLocaleProvider catalog={vm.catalog}>
      <GateCard vm={vm} />
    </PackageLocaleProvider>
  );
};

/** Separado para que o `useT` leia o catálogo do portão, e não o de fora dele. */
const GateCard: React.FC<{ vm: DefaultExtensionsGateViewModel }> = ({ vm }) => {
  const t = useT('core.marketplace');
  return (
    <S.Page>
      <S.Card role="status" aria-live="polite">
        <S.Header>
          <RiPuzzle2Line size={22} />
          <S.Title>{vm.finished ? t('onboarding.done.title') : t('onboarding.title')}</S.Title>
        </S.Header>
        {vm.finished ? (
          <>
            <S.Lead>{t('onboarding.done.lead')}</S.Lead>
            {vm.failures.map((failure) => (
              <S.Error key={failure.id} role="alert">{t('onboarding.failed', { ...failure.params, name: failure.name })}</S.Error>
            ))}
            <S.Actions>
              <Button type="button" onClick={vm.dismiss}>{t('onboarding.continue')}</Button>
            </S.Actions>
          </>
        ) : (
          <>
            <S.Lead>{t('onboarding.lead')}</S.Lead>
            <S.Progress>
              <Spinner size={18} />
              {t('onboarding.progress', { done: String(vm.done + 1), total: String(vm.total), name: vm.currentName })}
            </S.Progress>
          </>
        )}
      </S.Card>
    </S.Page>
  );
};
