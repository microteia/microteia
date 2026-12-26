import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { resolveFlatEntityConfig } from '../../domain/services/auditableEntities';
import { computeChangedFields, normalizeAllFields, buildAuditText, resolveSeverity, ACTION_TITLE } from '../../domain/services/auditDiff';
import { logAuditError } from './shared/logAuditError';
import { RETRIED_EVENT_OPTIONS, RETRY_WINDOW_EXPIRED, eventOutputId, runRetriedEvent } from './shared/retriedEvent';
import type { AuditAction } from '../../domain/entities/AuditLog';
import { isAggregateBackfillWriteFresh } from '../../domain/services/aggregateBackfill';
import { isBookkeepingWrite } from '../../domain/services/recordBookkeeping';
import { isRecordSeedWrite } from '../../domain/schema/screenSeed';
import { isOrganizationGone } from '../organization/organizationSuspension';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Escuta qualquer escrita em `tenants/{tenantId}/{collection}/{docId}` e gera um AuditLog para as duas
 * coleções fixas que restam (`members` e `screenDefinitions`) e para toda coleção de TELA declarada —
 * que se identifica pela declaração do tenant, ver `resolveFlatEntityConfig`. Coleções de
 * infraestrutura (lookups, aiConnections, etc.) são ignoradas.
 *
 * Uma coleção pode restringir quais ações audita, e quem diz isso é a própria tela
 * (`auditActions`): é a saída para a coleção cujo registro NASCE de máquina, em que auditar a
 * inclusão significaria um log por documento recebido.
 */
export const auditFlatEntityChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/{collection}/{docId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const { tenantId, collection, docId } = event.params;
    if (await isOrganizationGone(tenantId)) return;

    await runRetriedEvent('audit', `${tenantId}/${collection}/${docId}`, event.time, async () => {
      const config = await resolveFlatEntityConfig(getDI().getScreenDefinitionCache(), tenantId, collection);
      if (!config || (config.docIds && !config.docIds.includes(docId))) return;

      const before = event.data?.before;
      const after = event.data?.after;
      const beforeExists = before?.exists ?? false;
      const afterExists = after?.exists ?? false;
      if (!beforeExists && !afterExists) return;

      const action: AuditAction = !beforeExists ? 'CREATE' : !afterExists ? 'DELETE' : 'UPDATE';
      if (config.auditActions && !config.auditActions.includes(action)) return;

      const beforeData = (before?.data() as Record<string, unknown>) ?? {};
      const afterData = (after?.data() as Record<string, unknown>) ?? {};
      const referenceData = action === 'DELETE' ? beforeData : afterData;

      // A semente entra na Auditoria pela linha ÚNICA da passada (`recordSeedPass`), como o recálculo de
      // agregados: um catálogo de quinhentas raças não vira quinhentas linhas.
      if (action === 'CREATE' && isRecordSeedWrite(null, afterData)) return;

      if (action === 'UPDATE') {
        // A adoção de chave e o recálculo são registrados no job de cada um, não em uma linha de
        // auditoria por registro.
        if (isBookkeepingWrite(beforeData, afterData)) return;
        const di = getDI();
        const fromBackfill = await isAggregateBackfillWriteFresh(
          tenantId,
          collection,
          beforeData,
          afterData,
          (id) => di.getScreenDefinitionCache().getSchemaContext(id),
          (id) => di.getFreshSchemaContext(id),
        );
        if (fromBackfill) return;
      }

      const view = config.auditView ?? ((data: Record<string, unknown>) => data);
      let diff: { before?: Record<string, unknown>; after?: Record<string, unknown> } | undefined;
      let changedKeys: Record<string, unknown> = {};
      if (action === 'UPDATE') {
        const fieldDiff = computeChangedFields(view(beforeData), view(afterData));
        if (Object.keys(fieldDiff.after).length === 0) return;
        diff = fieldDiff;
        changedKeys = fieldDiff.after;
      } else if (action === 'DELETE') {
        diff = { before: normalizeAllFields(view(beforeData)) };
      }

      if (diff) {
        diff = await getDI().getFkNameEnricherService().enrichDiff(tenantId, collection, undefined, diff);
      }

      const displayName = config.getDisplayName(referenceData);
      const severity = resolveSeverity(action, collection, changedKeys);

      const actorUid = action === 'DELETE'
        ? ((beforeData.deletedBy as string | undefined) || (beforeData.updatedBy as string | undefined) || (beforeData.createdBy as string | undefined) || '')
        : ((afterData.updatedBy as string | undefined) || (afterData.createdBy as string | undefined) || (afterData.addedBy as string | undefined) || '');

      const denormalizedName = action === 'DELETE'
        ? (beforeData.deletedByName as string | undefined)
        : (afterData.updatedByName as string | undefined);
      const denormalizedPhoto = action === 'DELETE'
        ? (beforeData.deletedByPhotoURL as string | undefined)
        : (afterData.updatedByPhotoURL as string | undefined);

      const actor = denormalizedName
        ? { name: denormalizedName, photoURL: denormalizedPhoto ?? '' }
        : await getDI().getUserProfileLookupService().resolveActor(actorUid);

      // A gravação PELO PORTAL de quem provou a identidade leva a prova para a linha — é ela que
      // responde, anos depois, a quem pergunta quem praticou o ato. `updatedVia` é campo protegido:
      // só o motor do servidor escreve `portal`.
      const verified = action !== 'DELETE' && afterData.updatedVia === 'portal' && isPlainObject(afterData.portalVerified)
        ? afterData.portalVerified
        : null;
      const auditText = buildAuditText(action, displayName, actor.name, diff, verified);
      const entityLink = config.getEntityLink?.(tenantId, docId, undefined, referenceData);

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
        entityLink,
        linkCollection: collection,
        linkRecordId: docId,
        text: auditText.message,
        textParams: auditText.messageParams,
      });
    }, { onGiveUp: () => logAuditError(tenantId, collection, docId, new Error(RETRY_WINDOW_EXPIRED)) });
  },
);
