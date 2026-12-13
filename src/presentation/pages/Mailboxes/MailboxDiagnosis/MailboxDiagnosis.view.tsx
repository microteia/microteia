import React from 'react';
import type { MailboxView } from '../../../../domain/schema/mailbox';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Spinner } from '../../../components/ui/Spinner';
import { InfoBanner } from '../../../components/ui/InfoBanner';
import { useT } from '../../../shared/i18n/useT';
import { useMailboxDiagnosisViewModel } from './MailboxDiagnosis.viewmodel';
import { S } from './MailboxDiagnosis.styles';

interface MailboxDiagnosisProps {
  mailbox: MailboxView;
  onClose: () => void;
}

export const MailboxDiagnosis: React.FC<MailboxDiagnosisProps> = ({ mailbox, onClose }) => {
  const t = useT('core.automation');
  const vm = useMailboxDiagnosisViewModel(mailbox);

  return (
    <Modal title={vm.title} onClose={onClose} size="xlarge">
      <S.Body>
        <S.Description>{t('mailbox.diagnosis.description')}</S.Description>

        <S.Search>
          <S.Field>
            <S.Label htmlFor="diagnosis-from">{t('mailbox.diagnosis.field.from')}</S.Label>
            <Input id="diagnosis-from" value={vm.from} onChange={(event) => vm.setFrom(event.target.value)} />
          </S.Field>
          <S.Field>
            <S.Label htmlFor="diagnosis-subject">{t('mailbox.diagnosis.field.subject')}</S.Label>
            <Input id="diagnosis-subject" value={vm.subject} onChange={(event) => vm.setSubject(event.target.value)} />
          </S.Field>
          <S.Field>
            <S.Label htmlFor="diagnosis-days">{t('mailbox.diagnosis.field.days')}</S.Label>
            <Input id="diagnosis-days" type="number" value={vm.days} onChange={(event) => vm.setDays(event.target.value)} />
          </S.Field>
          <Button onClick={() => void vm.run()} $isLoading={vm.running} disabled={vm.running}>
            {t('mailbox.diagnosis.run')}
          </Button>
        </S.Search>

        {vm.workflows.length > 0 && (
          <S.Workflows>
            {vm.workflows.map((workflow) => (
              <div key={workflow.key}>
                <S.WorkflowName>
                  {workflow.name}
                  {workflow.state && <S.WorkflowState>{workflow.state}</S.WorkflowState>}
                </S.WorkflowName>
                {workflow.origins.map((origin) => <S.Origin key={origin}>{origin}</S.Origin>)}
              </div>
            ))}
          </S.Workflows>
        )}

        {vm.running && !vm.checked && <Spinner />}
        {vm.emptyText && <S.Empty>{vm.emptyText}</S.Empty>}
        {vm.truncatedText && <InfoBanner variant="info" message={vm.truncatedText} />}
        {vm.showRecover && <InfoBanner variant="warning" message={t('mailbox.diagnosis.recover')} />}

        {vm.rows.length > 0 && (
          <div>
            <S.Header>
              <div>{t('mailbox.diagnosis.column.date')}</div>
              <div>{t('mailbox.diagnosis.column.message')}</div>
              <div>{t('mailbox.diagnosis.column.outcome')}</div>
            </S.Header>
            <S.Rows>
              {vm.rows.map((row) => (
                <S.Row key={row.key}>
                  <S.Date>{row.date}</S.Date>
                  <S.Message>
                    <S.Sender title={row.sender}>{row.sender}</S.Sender>
                    <S.Subject title={row.subject}>{row.subject}</S.Subject>
                  </S.Message>
                  <S.Outcomes>
                    {row.outcomes.map((outcome) => (
                      <S.Outcome key={outcome.key} $tone={outcome.tone}>
                        {outcome.workflow && <S.OutcomeWorkflow>{outcome.workflow}</S.OutcomeWorkflow>}
                        {outcome.text}
                        {outcome.runsOf && (
                          <S.RunsLink type="button" onClick={() => vm.openRuns(outcome.runsOf as string)}>
                            {t('mailbox.diagnosis.open-run')}
                          </S.RunsLink>
                        )}
                      </S.Outcome>
                    ))}
                  </S.Outcomes>
                </S.Row>
              ))}
            </S.Rows>
          </div>
        )}

        {vm.checked && <S.Note>{t('mailbox.diagnosis.today')}</S.Note>}
      </S.Body>
    </Modal>
  );
};
