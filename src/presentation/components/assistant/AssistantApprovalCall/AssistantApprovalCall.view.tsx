import React from 'react';
import { InfoBanner } from '../../ui/InfoBanner';
import { useT } from '../../../shared/i18n/useT';
import { useAssistantApprovalCallViewModel } from './AssistantApprovalCall.viewmodel';
import type { AssistantApprovalCallProps } from './AssistantApprovalCall.viewmodel';
import { S } from './AssistantApprovalCall.styles';

/** Uma alteração que espera aprovação: o que muda, em quê, e o conteúdo exato a um toque. */
export const AssistantApprovalCall: React.FC<AssistantApprovalCallProps> = (props) => {
  const vm = useAssistantApprovalCallViewModel(props);
  const t = useT('core.assistant');

  return (
    <S.Card>
      <S.Tool>{props.toolLabel}</S.Tool>
      {vm.target && <S.Target>{vm.target}</S.Target>}
      {vm.on && <S.On>{t('approval.on-record', { name: vm.on })}</S.On>}
      {vm.note && <InfoBanner variant={vm.dangerous ? 'warning' : 'info'} message={vm.note} />}
      {vm.rows.length > 0 && (
        <S.Rows>
          {vm.rows.map((row) => (
            <S.Row key={row.key}>
              <S.Label>{row.label}</S.Label>
              {row.before !== null && <S.Before aria-label={t('approval.before')}>{row.before}</S.Before>}
              <S.After aria-label={t('approval.after')} $muted={row.unchanged}>
                {row.unchanged ? t('approval.unchanged', { value: row.after }) : row.after}
              </S.After>
            </S.Row>
          ))}
        </S.Rows>
      )}
      <S.Raw open={vm.rawOpen || undefined}>
        <S.RawToggle>{t('approval.raw')}</S.RawToggle>
        <S.RawInput>{vm.raw}</S.RawInput>
      </S.Raw>
    </S.Card>
  );
};
