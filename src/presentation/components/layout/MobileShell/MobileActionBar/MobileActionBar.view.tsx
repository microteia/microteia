import React from 'react';
import { RiMoreFill } from 'react-icons/ri';
import { ActionParametersModal } from '../../../ui/ActionParametersModal';
import { ConfirmModal } from '../../../ui/ConfirmModal';
import { getScreenIcon } from '../../../../shared/screenIcons';
import { useLabel, useT } from '../../../../shared/i18n/useT';
import type { ScreenActions } from '../../../../shared/entityScreen/useScreenActions';
import { useMobileActionBarViewModel } from './MobileActionBar.viewmodel';
import { S } from './MobileActionBar.styles';

/**
 * As ações do registro ao alcance do polegar (#158), com o nome escrito: no computador o ícone basta porque
 * a dica aparece ao passar o mouse, e aqui não há mouse. A permissão, as condições, a confirmação e os
 * parâmetros são os do cabeçalho do computador.
 */
export const MobileActionBar: React.FC<{ actions: ScreenActions }> = ({ actions }) => {
  const t = useT('core.ui');
  const label = useLabel();
  const vm = useMobileActionBarViewModel(actions);

  return (
    <>
      {vm.visible.length > 0 && (
        <S.Bar>
          {vm.visible.map((action) => (
            <S.Action
              key={action.key}
              type="button"
              $danger={action.danger}
              disabled={action.disabled}
              aria-pressed={action.active}
              onClick={action.onClick}
            >
              <S.Icon $on={action.active === true}>{getScreenIcon(action.iconKey, 18)}</S.Icon>
              <S.ActionLabel>{action.title}</S.ActionLabel>
            </S.Action>
          ))}
          {vm.rest.length > 0 && (
            <S.More type="button" onClick={vm.openList} aria-label={t('phone.record.more-actions')}>
              <RiMoreFill size={20} />
            </S.More>
          )}
        </S.Bar>
      )}

      {vm.isListOpen && (
        <S.Overlay onClick={(event) => event.target === event.currentTarget && vm.closeList()}>
          <S.Sheet role="dialog" aria-label={t('phone.record.more-actions')}>
            {vm.rest.map((action) => (
              <S.Row
                key={action.key}
                type="button"
                $danger={action.danger}
                disabled={action.disabled}
                aria-pressed={action.active}
                onClick={() => vm.runFromList(action)}
              >
                <S.Icon $on={action.active === true}>{getScreenIcon(action.iconKey, 20)}</S.Icon>
                {action.title}
              </S.Row>
            ))}
            <S.Row type="button" $danger={false} onClick={vm.closeList}>{t('action.cancel')}</S.Row>
          </S.Sheet>
        </S.Overlay>
      )}

      <ConfirmModal
        isOpen={actions.pendingAction !== null}
        title={label(actions.pendingAction?.title)}
        message={label(actions.pendingAction?.confirmMessage)}
        variant={actions.pendingAction?.danger ? 'danger' : 'default'}
        confirmLabel={t('action.run')}
        loading={actions.runningActionId !== null}
        onConfirm={actions.confirmPendingAction}
        onCancel={actions.cancelPendingAction}
      />
      <ActionParametersModal controller={actions.parameterPrompt} />
    </>
  );
};
