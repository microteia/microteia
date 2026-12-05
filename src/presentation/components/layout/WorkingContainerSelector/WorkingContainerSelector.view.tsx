import React from 'react';
import { S } from './WorkingContainerSelector.styles';
import { SearchSelect } from '../../ui/SearchSelect';
import { ConfirmModal } from '../../ui/ConfirmModal';
import { useT } from '../../../shared/i18n/useT';
import { getScreenIcon } from '../../../shared/screenIcons';
import { useWorkingContainerSelectorViewModel } from './WorkingContainerSelector.viewmodel';

/** O seletor do container de trabalho, na barra do topo. Só aparece no escritório que declarou um. */
export const WorkingContainerSelector: React.FC = () => {
  const vm = useWorkingContainerSelectorViewModel();
  const t = useT('core.records');
  if (!vm.visible) return null;
  return (
    <S.Wrapper>
      <S.Icon title={vm.label} aria-label={vm.label} role="img">{getScreenIcon(vm.icon, 16)}</S.Icon>
      <SearchSelect options={vm.options} value={vm.value} onChange={vm.onChange} />
      <ConfirmModal
        isOpen={vm.confirm.open}
        title={t('working-container.switch.title')}
        message={vm.confirm.message}
        confirmLabel={t('working-container.switch.confirm')}
        onConfirm={vm.confirmSwitch}
        onCancel={vm.cancelSwitch}
      />
    </S.Wrapper>
  );
};
