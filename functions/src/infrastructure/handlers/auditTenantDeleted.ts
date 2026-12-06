import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { buildTenantDeletedText } from '../../domain/services/auditDiff';
import { logAuditError } from './shared/logAuditError';
import { RETRIED_EVENT_OPTIONS, RETRY_WINDOW_EXPIRED, eventOutputId, runRetriedEvent } from './shared/retriedEvent';

/**
 * Exclusão de um Tenant inteiro é o evento mais crítico do sistema (cascata de todos os
 * dados do escritório) — registrada sempre como severidade CRITICAL, fora da allowlist
 * genérica de `auditFlatEntityChange`.
 */
export const auditTenantDeleted = onDocumentDeleted(
  { document: 'tenants/{tenantId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const { tenantId } = event.params;
    await runRetriedEvent('audit', tenantId, event.time, async () => {
      const data = (event.data?.data() as Record<string, unknown>) ?? {};
      const tenantName = (data.name as string | undefined) || tenantId;
      // Quem pediu a exclusão (#121) é o autor; o dono só sobra para o escritório apagado por fora dela.
      const actorUid = (data.deletingBy as string | undefined) || (data.ownerId as string | undefined) || '';
      const actor = await getDI().getUserProfileLookupService().resolveActor(actorUid);

      const auditText = buildTenantDeletedText(actor.name, tenantName);
      await getDI().getCreateAuditLogUseCase().execute({
        id: eventOutputId('audit', event.id),
        tenantId,
        title: '@core.admin/audit.tenant-deleted.title',
        userId: actorUid || 'system',
        userName: actor.name,
        photoURL: actor.photoURL,
        action: 'DELETE',
        severity: 'CRITICAL',
        entity: 'Tenant',
        entityId: tenantId,
        text: auditText.message,
        textParams: auditText.messageParams,
      });
    }, { onGiveUp: () => logAuditError(tenantId, 'tenants', tenantId, new Error(RETRY_WINDOW_EXPIRED)) });
  },
);
