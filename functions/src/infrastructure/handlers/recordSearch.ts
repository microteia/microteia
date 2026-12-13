import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getDI } from '../di/container';
import { RESERVED_COLLECTIONS } from '../../domain/schema/screenEntity';
import { RECORD_SEARCH_JOBS_COLLECTION } from '../../domain/schema/recordSearch';
import {
  deriveRecordSearchOnWrite,
  reconcileRecordSearch as reconcileRecordSearchForTenant,
  runRecordSearchRound,
} from '../../domain/services/recordSearchEngine';
import { encodeRecordVersion } from '../../data/repositories/FirebaseRecordSearchRepository';
import { propagateVisibilityRootOnWrite } from '../../domain/services/visibilityRootBackfill';
import { stampMissingCreatedAt } from '../../domain/services/recordCreatedAt';
import type { CreatedAtStamp } from '../../domain/services/recordCreatedAt';
import { isOfficeMember, requirePermission } from './shared/requirePermission';
import { searchVisibleRecordIds } from '../../domain/services/recordSearchQuery';
import { collectionPermissionId } from '../../domain/schema/access/permission';
import { SCHEMA_CHANGE_TRIGGER_OPTIONS, runSchemaChangeReconciler } from './shared/schemaChangeTrigger';
import { RETRIED_EVENT_OPTIONS, isTooOldToRetry } from './shared/retriedEvent';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const REGION = 'southamerica-east1';

/** O mesmo teto do backfill dos agregados: uma rodada que falha sempre igual não vira custo sem fim. */
const MAX_EVENT_AGE_MS = 15 * 60_000;

/**
 * Os termos de busca de um registro, a propagação quando o título dele muda, e o `createdAt` de quem
 * nasceu sem ele (#77).
 *
 * Gatilho próprio, como o dos agregados e o do portal: uma falha na busca não pode derrubar a
 * auditoria nem os eventos. Coleção reservada sai antes de qualquer leitura — inclusive os próprios
 * jobs da busca, cuja gravação acorda este mesmo gatilho.
 */
export const deriveRecordSearchOnEntityChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/{collection}/{docId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const { tenantId, collection, docId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    if (RESERVED_COLLECTIONS.has(collection)) return;
    const before = event.data?.before;
    const after = event.data?.after;
    // A raiz herdada desce a cadeia por AQUI (#71), antes de a busca descartar a gravação de
    // contabilidade: é justamente o carimbo gravado pelo backfill ou pela própria propagação que leva o
    // nível seguinte. Mora neste gatilho, e não num sétimo, porque cada gatilho curinga a mais acorda uma
    // instância a cada gravação de registro — e o caso comum aqui compara dois valores e sai.
    // As três gravações são condicionadas à versão do registro: a entrega atrasada que chega depois de
    // uma gravação mais nova é descartada pelo Firestore, e a reentrega não volta o registro para trás.
    // Uma falha não impede as outras; a reentrega vem no fim, refazendo as três (#109).
    const failures: unknown[] = [];
    try {
      await propagateVisibilityRootOnWrite(
        tenantId,
        collection,
        docId,
        before?.exists ? (before.data() as Record<string, unknown>) : null,
        after?.exists ? (after.data() as Record<string, unknown>) : null,
        getDI().getVisibilityRootDeps(),
      );
    } catch (error) {
      console.error(`[visibility-root] Falha ao propagar a raiz de ${tenantId}/${collection}/${docId}:`, error);
      failures.push(error);
    }
    // O `createdAt` que faltava (#77) é carimbado ANTES da busca, e a busca grava sobre a versão do
    // carimbo: as duas gravações condicionadas à mesma versão disputariam, e se o carimbo ganhasse, a
    // gravação dele seria contabilidade — a busca a descartaria, e o registro ficaria sem termos.
    let stamp: CreatedAtStamp | null = null;
    try {
      stamp = after?.exists
        ? await stampMissingCreatedAt(
          tenantId,
          collection,
          {
            id: docId,
            data: after.data() as Record<string, unknown>,
            documentCreatedAt: after.createTime?.toDate() ?? null,
            version: encodeRecordVersion(after.updateTime),
          },
          getDI().getRecordCreatedAtDeps(),
        )
        : null;
    } catch (error) {
      console.error(`[record-created-at] Falha ao carimbar a criação de ${tenantId}/${collection}/${docId}:`, error);
      failures.push(error);
    }
    try {
      await deriveRecordSearchOnWrite(
        tenantId,
        collection,
        docId,
        before?.exists ? (before.data() as Record<string, unknown>) : null,
        after?.exists
          ? stamp
            ? { id: docId, data: { ...(after.data() as Record<string, unknown>), createdAt: stamp.createdAt }, version: stamp.version }
            : { id: docId, data: after.data() as Record<string, unknown>, version: encodeRecordVersion(after.updateTime) }
          : null,
        getDI().getRecordSearchDeps(),
      );
    } catch (error) {
      console.error(`[record-search] Falha ao derivar a busca de ${tenantId}/${collection}/${docId}:`, error);
      failures.push(error);
    }
    if (failures.length > 0 && !isTooOldToRetry(event.time)) throw failures[0];
  },
);

/**
 * Uma rodada por gravação no job. A rodada fecha gravando o avanço — e é essa gravação que dispara a
 * seguinte. Uma rodada que falha é reentregue (`retry`); a que passou do teto de idade é acordada
 * pela próxima conferência.
 */
export const runRecordSearchJob = onDocumentWritten(
  {
    document: `tenants/{tenantId}/${RECORD_SEARCH_JOBS_COLLECTION}/{jobId}`,
    region: REGION,
    retry: true,
    timeoutSeconds: 300,
    ...EVENT_TRIGGER_CPU,
  },
  async (event) => {
    const after = event.data?.after;
    if (!after?.exists) return;
    if (Date.now() - new Date(event.time).getTime() > MAX_EVENT_AGE_MS) return;
    const round = (after.data() as { round?: unknown }).round;
    const { tenantId, jobId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runRecordSearchRound(tenantId, jobId, typeof round === 'number' ? round : 0, getDI().getRecordSearchDeps());
  },
);

/**
 * A porta automática: toda gravação de tela confere o que entra na busca. Vem da DECLARAÇÃO, e não da
 * instalação — o pacote, o Form Design, o MCP e o Console mudam a tela por caminhos diferentes, e
 * todos passam por aqui.
 */
export const reconcileRecordSearchOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', ...SCHEMA_CHANGE_TRIGGER_OPTIONS },
  async (event) => {
    const { tenantId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runSchemaChangeReconciler('record-search', tenantId, event.time, () => reconcileRecordSearchForTenant(tenantId, getDI().getRecordSearchDeps()));
  },
);

/**
 * A conferência pedida pela listagem — a porta que cobre o escritório que atualiza o kernel com
 * registros antigos e não salva tela nenhuma depois. Pede pertencimento, não permissão: ela não
 * concede nada nem aceita parâmetro além do escritório, e repetida custa as leituras da conferência e
 * nenhuma gravação.
 */
export const reconcileRecordSearch = onCall(
  { region: REGION, cors: true },
  async (request): Promise<{ changed: number }> => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    }
    const { tenantId } = request.data as { tenantId?: string };
    if (!tenantId) {
      throw new HttpsError('invalid-argument', '@core.automation/handler.tenant.missing');
    }
    if (!(await isOfficeMember(tenantId, request.auth))) {
      throw new HttpsError('permission-denied', '@core.access/permission.denied', { permission: 'members' });
    }
    const changed = await reconcileRecordSearchForTenant(tenantId, getDI().getRecordSearchDeps());
    return { changed };
  },
);

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/**
 * A busca de quem tem a leitura restrita por registro numa coleção (`memberVisibility`). Pede a
 * leitura da coleção, como a assinatura dela pede; o que a pessoa VÊ dentro dela é decidido registro
 * a registro, pela mesma pergunta da regra. Devolve ids — o cliente lê cada um pela própria regra.
 */
export const searchRecords = onCall(
  { region: REGION, cors: true },
  async (request): Promise<{ ids: string[] }> => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    }
    const data = (request.data ?? {}) as { tenantId?: unknown; collection?: unknown; query?: unknown; limit?: unknown };
    const tenantId = text(data.tenantId);
    const collection = text(data.collection);
    const query = text(data.query);
    if (!tenantId) throw new HttpsError('invalid-argument', '@core.automation/handler.tenant.missing');
    if (!collection || RESERVED_COLLECTIONS.has(collection) || !query) return { ids: [] };

    const permissions = await requirePermission(tenantId, request.auth, collectionPermissionId(collection, 'read'));
    const limit = typeof data.limit === 'number' && Number.isFinite(data.limit) ? data.limit : 10;
    const ids = await searchVisibleRecordIds(
      tenantId,
      collection,
      query,
      limit,
      { uid: request.auth.uid, permissions },
      getDI().getRecordSearchDeps(),
    );
    return { ids };
  },
);
