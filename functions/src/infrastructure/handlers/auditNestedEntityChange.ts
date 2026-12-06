import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { resolveNestedEntityConfig } from '../../domain/services/auditableEntities';
import { computeChangedFields, normalizeAllFields, buildAuditText, resolveSeverity, ACTION_TITLE } from '../../domain/services/auditDiff';
import { logAuditError } from './shared/logAuditError';
import { RETRIED_EVENT_OPTIONS, RETRY_WINDOW_EXPIRED, eventOutputId, runRetriedEvent } from './shared/retriedEvent';
import { nestedAuditActor } from '../../domain/services/nestedAuditActor';
import { RECORD_DOCUMENT_LINK_STAMPS } from '../../domain/services/recordDocumentLinks';
import type { AuditAction } from '../../domain/entities/AuditLog';
import { isOrganizationGone } from '../organization/organizationSuspension';

/**
 * Escuta escritas em `tenants/{tenantId}/{parent}/{parentId}/{sub}/{docId}` — cobre as notas e os
 * documentos de qualquer registro de tela declarada. A identidade vem da tela do pai
 * (`resolveNestedEntityConfig`), como em `auditFlatEntityChange`.
 */
export const auditNestedEntityChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/{parent}/{parentId}/{sub}/{docId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const { tenantId, parent, parentId, sub, docId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    const collectionLabel = `${parent}/${parentId}/${sub}`;
    await runRetriedEvent('audit', `${tenantId}/${collectionLabel}/${docId}`, event.time, async () => {
      const config = await resolveNestedEntityConfig(getDI().getScreenDefinitionCache(), tenantId, parent, sub);
      if (!config) return;

      const before = event.data?.before;
      const after = event.data?.after;
      const beforeExists = before?.exists ?? false;
      const afterExists = after?.exists ?? false;
      if (!beforeExists && !afterExists) return;

      const action: AuditAction = !beforeExists ? 'CREATE' : !afterExists ? 'DELETE' : 'UPDATE';
      const beforeData = (before?.data() as Record<string, unknown>) ?? {};
      const afterData = (after?.data() as Record<string, unknown>) ?? {};

      let diff: { before?: Record<string, unknown>; after?: Record<string, unknown> } | undefined;
      let changedKeys: Record<string, unknown> = {};
      if (action === 'UPDATE') {
        // A troca do token do link permanente (`portal.documentLinks`) não é alteração de ninguém.
        const fieldDiff = computeChangedFields(beforeData, afterData, sub === 'documents' ? [...RECORD_DOCUMENT_LINK_STAMPS] : []);
        if (Object.keys(fieldDiff.after).length === 0) return;
        diff = fieldDiff;
        changedKeys = fieldDiff.after;
      } else if (action === 'DELETE') {
        diff = { before: normalizeAllFields(beforeData) };
      }

      const referenceData = action === 'DELETE' ? beforeData : afterData;
      const displayName = config.getDisplayName(referenceData);
      const severity = resolveSeverity(action, sub, changedKeys);

      const author = nestedAuditActor(action, beforeData, afterData);
      const actorUid = author.uid;
      const actor = author.name
        ? { name: author.name, photoURL: author.photoURL ?? '' }
        : await getDI().getUserProfileLookupService().resolveActor(actorUid);

      const auditText = buildAuditText(action, displayName, actor.name, diff);
      const entityLink = config.getEntityLink?.(tenantId, docId, parentId, referenceData);

      await getDI().getCreateAuditLogUseCase().execute({
        id: eventOutputId('audit', event.id),
        tenantId,
        title: '@core.admin/audit.title',
        // `entity` fica de fora pelo mesmo motivo do texto: quem o preenche é a tela que exibe.
        titleParams: { action: ACTION_TITLE[action] },
        userId: actorUid || 'system',
        userName: actor.name,
        photoURL: actor.photoURL,
        action,
        severity,
        entity: config.entityKey,
        entityId: docId,
        // O que se abre é o PAI: a nota e o documento não têm tela própria.
        linkCollection: parent,
        linkRecordId: parentId,
        entityLink,
        text: auditText.message,
        textParams: auditText.messageParams,
      });
    }, { onGiveUp: () => logAuditError(tenantId, collectionLabel, docId, new Error(RETRY_WINDOW_EXPIRED)) });
  },
);
