import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useTenant } from '../../../../stores/useTenant';
import { useAuthorization } from '../../../../stores/useAuthorization';
import { useNotification } from '../../../../stores/useNotification';
import { useWorkspace } from '../../../../stores/useWorkspace';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import { PERMISSION_AUTOMATION_MANAGE } from '../../../../domain/schema/access';
import { MAIL_MESSAGE_RETENTION_DAYS } from '../../../../domain/schema/mailbox';
import type { MailReceivedLine, MailboxView } from '../../../../domain/schema/mailbox';
import { makeManageMailboxUseCase } from '../../../../domain/usecases/mailboxes/ManageMailboxUseCase';
import { mailRunStatusKey, mailRunTone } from '../mailRunStatus';
import type { MailRunTone } from '../mailRunStatus';

export interface ReceivedDeliveryLine {
  key: string;
  workflow: string;
  status: string;
  tone: MailRunTone;
  /** A automação cujas execuções abrir, quando quem vê pode abri-las e a execução existe. */
  runsOf: string | null;
}

export interface ReceivedRow {
  key: string;
  receivedAt: string;
  sender: string;
  subject: string;
  deliveries: ReceivedDeliveryLine[];
}

export interface MailboxReceivedViewModel {
  description: string;
  loading: boolean;
  rows: ReceivedRow[];
  emptyText: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => Promise<void>;
  openRuns: (workflowId: string) => void;
}

/**
 * "Recebidos" (#145): o que a caixa ENTREGUE, em páginas. São as marcas que a entrega já guarda — nada novo é
 * gravado, e o que nenhuma automação quis nunca esteve lá. Vale para as duas fontes.
 */
export const useMailboxReceivedViewModel = (mailbox: MailboxView): MailboxReceivedViewModel => {
  const { mailboxService } = useDI();
  const { currentTenant } = useTenant();
  const { can } = useAuthorization();
  const { notify } = useNotification();
  const { openTab } = useWorkspace();
  const t = useT('core.automation');
  const label = useLabel();
  const { formatDateTime } = useLocaleFormat();

  const uc = useMemo(() => makeManageMailboxUseCase(mailboxService), [mailboxService]);
  const tenantId = currentTenant?.id ?? '';
  const canOpenRuns = can(PERMISSION_AUTOMATION_MANAGE);

  const [lines, setLines] = useState<MailReceivedLine[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const fail = useCallback((error: unknown) => {
    notify(label(error instanceof Error ? error.message : String(error), errorParamsOf(error)), 'error');
  }, [notify, label]);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    uc.received(tenantId, mailbox.id, null)
      .then((page) => {
        if (cancelled) return;
        setLines(page.lines);
        setCursor(page.nextCursor);
      })
      .catch((error) => { if (!cancelled) fail(error); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tenantId, uc, mailbox.id, fail]);

  const loadMore = useCallback(async () => {
    if (!tenantId || !cursor) return;
    setLoadingMore(true);
    try {
      const page = await uc.received(tenantId, mailbox.id, cursor);
      setLines((current) => [...current, ...page.lines]);
      setCursor(page.nextCursor);
    } catch (error) {
      fail(error);
    } finally {
      setLoadingMore(false);
    }
  }, [tenantId, cursor, uc, mailbox.id, fail]);

  const rows = useMemo<ReceivedRow[]>(() => lines.map((line) => ({
    key: line.key,
    receivedAt: formatDateTime(line.receivedAt),
    sender: line.from,
    subject: line.subject || t('mailbox.diagnosis.no-subject'),
    deliveries: line.deliveries.map((delivery) => ({
      key: delivery.workflowId,
      workflow: delivery.name ? label(delivery.name) : t('mailbox.subscription.unknown'),
      status: t(mailRunStatusKey(delivery.run.status)),
      tone: mailRunTone(delivery.run.status),
      runsOf: canOpenRuns && delivery.run.status ? delivery.workflowId : null,
    })),
  })), [lines, formatDateTime, t, label, canOpenRuns]);

  const openRuns = useCallback((workflowId: string) => openTab(`view-workflow:${workflowId}::executions`), [openTab]);

  return {
    description: t('mailbox.received.description', { days: String(MAIL_MESSAGE_RETENTION_DAYS) }),
    loading,
    rows,
    emptyText: !loading && lines.length === 0 ? t('mailbox.received.empty', { days: String(MAIL_MESSAGE_RETENTION_DAYS) }) : null,
    hasMore: cursor !== null,
    loadingMore,
    loadMore,
    openRuns,
  };
};
