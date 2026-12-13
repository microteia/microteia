import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useTenant } from '../../../../stores/useTenant';
import { useAuthorization } from '../../../../stores/useAuthorization';
import { useNotification } from '../../../../stores/useNotification';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';
import { useSettingsSections } from '../../../shared/settings/useSettingsCatalog';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import { PERMISSION_AUTOMATION_MANAGE } from '../../../../domain/schema/access';
import { MAILBOX_DIAGNOSIS_DEFAULT_DAYS, MAILBOX_DIAGNOSIS_MAX_MESSAGES } from '../../../../domain/schema/mailbox';
import type {
  MailDiagnosisVerdict,
  MailFilterListOrigin,
  MailboxDiagnosis as Diagnosis,
  MailboxView,
} from '../../../../domain/schema/mailbox';
import { makeManageMailboxUseCase } from '../../../../domain/usecases/mailboxes/ManageMailboxUseCase';

export type DiagnosisTone = 'ok' | 'bad' | 'warn' | 'muted';

export interface DiagnosisOutcomeLine {
  key: string;
  /** O nome da automação — só quando a caixa alimenta mais de uma. */
  workflow: string | null;
  text: string;
  tone: DiagnosisTone;
  /** A automação cujas execuções abrir, quando quem vê pode abri-las. */
  runsOf: string | null;
}

export interface DiagnosisRow {
  key: string;
  date: string;
  sender: string;
  subject: string;
  outcomes: DiagnosisOutcomeLine[];
}

export interface DiagnosisWorkflowLine {
  key: string;
  name: string;
  /** O estado, quando a automação não está recebendo. */
  state: string | null;
  origins: string[];
}

export interface MailboxDiagnosisViewModel {
  title: string;
  from: string;
  subject: string;
  days: string;
  setFrom: (value: string) => void;
  setSubject: (value: string) => void;
  setDays: (value: string) => void;
  run: () => Promise<void>;
  running: boolean;
  checked: boolean;
  workflows: DiagnosisWorkflowLine[];
  rows: DiagnosisRow[];
  emptyText: string | null;
  truncatedText: string | null;
  showRecover: boolean;
  openRuns: (workflowId: string) => void;
}

const STATUS_KEYS: Record<string, string> = {
  RUNNING: 'executions.status.running',
  SUCCESS: 'executions.status.success',
  FAILED: 'executions.status.failed',
  PARTIAL: 'executions.status.partial',
  WAITING: 'executions.status.waiting',
  CANCELLED: 'executions.status.cancelled',
};

const toneOf = (verdict: MailDiagnosisVerdict): DiagnosisTone => {
  if (verdict.outcome === 'delivered') {
    const status = verdict.run?.status;
    return status === 'SUCCESS' ? 'ok' : status === 'FAILED' || status === 'PARTIAL' ? 'bad' : 'muted';
  }
  return verdict.outcome === 'refused' || verdict.outcome === 'missed-by-earlier-filter' || verdict.outcome === 'subscription-inactive'
    ? 'warn'
    : 'muted';
};

/**
 * A verificação da caixa (#145). Roda ao abrir, com os dias padrão, porque abrir já é o pedido; depois, a
 * cada "Verificar". Nada aqui é guardado: a resposta vive no estado deste painel e some ao fechá-lo.
 */
export const useMailboxDiagnosisViewModel = (mailbox: MailboxView): MailboxDiagnosisViewModel => {
  const { mailboxService } = useDI();
  const { currentTenant } = useTenant();
  const { can } = useAuthorization();
  const { notify } = useNotification();
  const { openTab } = useWorkspace();
  const t = useT('core.automation');
  const label = useLabel();
  const { formatDateTime } = useLocaleFormat();
  const sections = useSettingsSections();

  const uc = useMemo(() => makeManageMailboxUseCase(mailboxService), [mailboxService]);
  const tenantId = currentTenant?.id ?? '';
  const canOpenRuns = can(PERMISSION_AUTOMATION_MANAGE);

  const [from, setFrom] = useState('');
  const [subject, setSubject] = useState('');
  const [days, setDays] = useState(String(MAILBOX_DIAGNOSIS_DEFAULT_DAYS));
  const [running, setRunning] = useState(true);
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);

  const fail = useCallback((error: unknown) => {
    notify(label(error instanceof Error ? error.message : String(error), errorParamsOf(error)), 'error');
  }, [notify, label]);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    uc.diagnose(tenantId, mailbox.id, {})
      .then((found) => { if (!cancelled) setDiagnosis(found); })
      .catch((error) => { if (!cancelled) fail(error); })
      .finally(() => { if (!cancelled) setRunning(false); });
    return () => { cancelled = true; };
  }, [tenantId, uc, mailbox.id, fail]);

  const run = useCallback(async () => {
    if (!tenantId) return;
    setRunning(true);
    try {
      const parsed = Number(days);
      setDiagnosis(await uc.diagnose(tenantId, mailbox.id, {
        from,
        subject,
        ...(Number.isFinite(parsed) && parsed > 0 ? { days: parsed } : {}),
      }));
    } catch (error) {
      fail(error);
    } finally {
      setRunning(false);
    }
  }, [tenantId, uc, mailbox.id, from, subject, days, fail]);

  const settingLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const section of sections) for (const property of section.properties) labels.set(property.key, property.label);
    return labels;
  }, [sections]);

  const originText = useCallback((dimension: 'from' | 'subject', origin: MailFilterListOrigin): string => {
    if (origin.source === 'setting') {
      return t(`mailbox.diagnosis.origin.${dimension}.setting`, { setting: settingLabels.get(origin.key) ?? origin.key });
    }
    return origin.emptySetting
      ? t(`mailbox.diagnosis.origin.${dimension}.empty-setting`, { setting: settingLabels.get(origin.emptySetting) ?? origin.emptySetting })
      : t(`mailbox.diagnosis.origin.${dimension}.declaration`);
  }, [t, settingLabels]);

  const workflowName = useCallback(
    (name: string) => (name ? label(name) : t('mailbox.subscription.unknown')),
    [label, t],
  );

  const workflows = useMemo<DiagnosisWorkflowLine[]>(() => (diagnosis?.workflows ?? []).map((workflow) => ({
    key: workflow.workflowId,
    name: workflowName(workflow.name),
    state: workflow.state === 'active' ? null : t(`mailbox.subscription.${workflow.state}`),
    origins: [originText('from', workflow.origin.from), originText('subject', workflow.origin.subject)],
  })), [diagnosis, workflowName, originText, t]);

  const verdictText = useCallback((verdict: MailDiagnosisVerdict): string => {
    if (verdict.outcome === 'delivered') {
      const status = verdict.run?.status;
      const statusText = status && STATUS_KEYS[status] ? t(STATUS_KEYS[status]) : t('mailbox.diagnosis.run.none');
      return `${t('mailbox.diagnosis.outcome.delivered')} · ${statusText}`;
    }
    if (verdict.outcome === 'refused') {
      const reasons = (verdict.refusals ?? []).map((reason) => t(`mailbox.diagnosis.refusal.${reason}`)).join('; ');
      return t('mailbox.diagnosis.outcome.refused', { reasons });
    }
    return t(`mailbox.diagnosis.outcome.${verdict.outcome}`);
  }, [t]);

  const rows = useMemo<DiagnosisRow[]>(() => {
    if (!diagnosis) return [];
    const names = new Map(diagnosis.workflows.map((workflow) => [workflow.workflowId, workflowName(workflow.name)]));
    const several = diagnosis.workflows.length > 1;
    return diagnosis.messages.map((message, index) => ({
      key: `${index}-${message.date ?? ''}`,
      date: message.date ? formatDateTime(message.date) : '',
      sender: message.fromName ? `${message.fromName} <${message.from}>` : message.from,
      subject: message.subject || t('mailbox.diagnosis.no-subject'),
      outcomes: message.verdicts.map((verdict) => ({
        key: verdict.workflowId,
        workflow: several ? names.get(verdict.workflowId) ?? null : null,
        text: verdictText(verdict),
        tone: toneOf(verdict),
        runsOf: verdict.outcome === 'delivered' && verdict.run?.status && canOpenRuns ? verdict.workflowId : null,
      })),
    }));
  }, [diagnosis, workflowName, formatDateTime, t, verdictText, canOpenRuns]);

  const openRuns = useCallback((workflowId: string) => openTab(`view-workflow:${workflowId}::executions`), [openTab]);

  return {
    title: t('mailbox.diagnosis.title', { name: mailbox.name }),
    from,
    subject,
    days,
    setFrom,
    setSubject,
    setDays,
    run,
    running,
    checked: diagnosis !== null,
    workflows,
    rows,
    emptyText: diagnosis && diagnosis.messages.length === 0 ? t('mailbox.diagnosis.empty', { days: String(diagnosis.days) }) : null,
    truncatedText: diagnosis?.truncated ? t('mailbox.diagnosis.truncated', { max: String(MAILBOX_DIAGNOSIS_MAX_MESSAGES) }) : null,
    showRecover: !!diagnosis?.messages.some((message) => message.verdicts.some((verdict) => verdict.outcome === 'missed-by-earlier-filter')),
    openRuns,
  };
};
