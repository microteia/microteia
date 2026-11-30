import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { getWorkflowEventPrefix } from '../../domain/services/workflowEventEntities';
import { isBookkeepingWrite } from '../../domain/services/recordBookkeeping';
import { recountRollupsForRecordChange } from '../../domain/services/recountRollups';
import { reconcileRollupBackfills, runRollupBackfillRound } from '../../domain/services/rollupBackfill';
import { ROLLUP_BACKFILL_COLLECTION } from '../../domain/schema/rollupSpec';

const REGION = 'southamerica-east1';

/**
 * Entrega mais velha que isto não é refeita. Com `retry`, o Firebase reentrega uma falha por dias, e uma
 * recontagem que falha sempre do mesmo jeito viraria custo sem fim. Menor que a vida da lápide de um
 * grupo vazio (`ROLLUP_TOMBSTONE_TTL_MS`): é essa margem que deixa a limpeza apagá-la sem risco.
 */
const MAX_RECOUNT_EVENT_AGE_MS = 30 * 60_000;
const MAX_BACKFILL_EVENT_AGE_MS = 15 * 60_000;

const isTooOld = (time: string, maxAge: number): boolean => Date.now() - new Date(time).getTime() > maxAge;

/**
 * Reconta os grupos dos rollups quando um registro muda (#62).
 *
 * Gatilho PRÓPRIO, e não um passo de `recomputeAggregatesOnEntityChange`, por causa do `retry`: o grupo
 * que ficasse com o número de antes só seria corrigido na próxima gravação dele, e recontar de novo é
 * seguro — a recontagem é idempotente e a mais velha nunca grava por cima da mais nova. O agregado de
 * campo não tem `retry`, e acrescentá-lo lá refaria também a publicação dos pais.
 */
export const recountRollupsOnRecordChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/{collection}/{docId}', region: REGION, retry: true },
  async (event) => {
    const { tenantId, collection, docId } = event.params;
    if (!getWorkflowEventPrefix(collection)) return;
    if (isTooOld(event.time, MAX_RECOUNT_EVENT_AGE_MS)) {
      console.error(`[rollup] Entrega de ${tenantId}/${collection}/${docId} abandonada depois de ${MAX_RECOUNT_EVENT_AGE_MS / 60_000} min de falhas.`);
      return;
    }

    const before = event.data?.before;
    const after = event.data?.after;
    const beforeData = before?.exists ? (before.data() as Record<string, unknown>) : null;
    const afterData = after?.exists ? (after.data() as Record<string, unknown>) : null;
    if (!beforeData && !afterData) return;
    if (isBookkeepingWrite(beforeData, afterData)) return;

    await recountRollupsForRecordChange(tenantId, collection, beforeData, afterData, getDI().getRollupRecountDeps());
  },
);

/** A porta automática: toda gravação de tela confere declarado × preenchido, como a dos agregados. */
export const reconcileRollupsOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', region: REGION },
  async (event) => {
    const { tenantId } = event.params;
    try {
      await reconcileRollupBackfills(tenantId, getDI().getRollupBackfillDeps());
    } catch (error) {
      console.error(`[rollup-backfill] Falha ao conferir os rollups de ${tenantId}:`, error);
    }
  },
);

/** Uma rodada por gravação no job; a rodada fecha gravando o cursor, e é essa gravação que dispara a seguinte. */
export const runRollupBackfill = onDocumentWritten(
  {
    document: `tenants/{tenantId}/${ROLLUP_BACKFILL_COLLECTION}/{collection}`,
    region: REGION,
    retry: true,
    timeoutSeconds: 300,
  },
  async (event) => {
    if (!event.data?.after.exists) return;
    if (isTooOld(event.time, MAX_BACKFILL_EVENT_AGE_MS)) return;

    const { tenantId, collection } = event.params;
    await runRollupBackfillRound(tenantId, collection, getDI().getRollupBackfillDeps());
  },
);
