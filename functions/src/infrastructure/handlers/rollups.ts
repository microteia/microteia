import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { getWorkflowEventPrefix } from '../../domain/services/workflowEventEntities';
import { ledgerIgnoresWrite, updateRollupsForRecordChange } from '../../domain/services/rollupLedger';
import { reconcileRollupBackfills, runRollupBackfillRound } from '../../domain/services/rollupBackfill';
import { ROLLUP_BACKFILL_COLLECTION } from '../../domain/schema/rollupSpec';
import { SCHEMA_CHANGE_TRIGGER_OPTIONS, runSchemaChangeReconciler } from './shared/schemaChangeTrigger';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const REGION = 'southamerica-east1';

/**
 * Entrega mais velha que isto não é refeita. Com `retry`, o Firebase reentrega uma falha por dias, e uma
 * transação que falha sempre do mesmo jeito viraria custo sem fim.
 */
const MAX_LEDGER_EVENT_AGE_MS = 30 * 60_000;
const MAX_BACKFILL_EVENT_AGE_MS = 15 * 60_000;

const isTooOld = (time: string, maxAge: number): boolean => Date.now() - new Date(time).getTime() > maxAge;

/**
 * Leva o razão dos rollups ao estado do registro quando ele muda (#62).
 *
 * Gatilho PRÓPRIO, e não um passo de `recomputeAggregatesOnEntityChange`: os dois têm `retry`, e numa
 * function só a falha de um refaria o outro. O grupo que ficasse com o número de antes só seria corrigido na
 * próxima gravação do registro, e refazer é seguro — a transação parte do registro como está agora, e o
 * razão já igual a ele não muda nada.
 */
export const updateRollupsOnRecordChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/{collection}/{docId}', region: REGION, retry: true, ...EVENT_TRIGGER_CPU },
  async (event) => {
    const { tenantId, collection, docId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    if (!getWorkflowEventPrefix(collection)) return;
    if (isTooOld(event.time, MAX_LEDGER_EVENT_AGE_MS)) {
      console.error(`[rollup] Entrega de ${tenantId}/${collection}/${docId} abandonada depois de ${MAX_LEDGER_EVENT_AGE_MS / 60_000} min de falhas.`);
      return;
    }

    const before = event.data?.before;
    const after = event.data?.after;
    const beforeData = before?.exists ? (before.data() as Record<string, unknown>) : null;
    const afterData = after?.exists ? (after.data() as Record<string, unknown>) : null;
    if (!beforeData && !afterData) return;
    if (ledgerIgnoresWrite(beforeData, afterData)) return;

    await updateRollupsForRecordChange(tenantId, collection, docId, beforeData, afterData, getDI().getRollupLedgerDeps());
  },
);

/** A porta automática: toda gravação de tela confere declarado × preenchido, como a dos agregados. */
export const reconcileRollupsOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', ...SCHEMA_CHANGE_TRIGGER_OPTIONS },
  async (event) => {
    const { tenantId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runSchemaChangeReconciler('rollup-backfill', tenantId, event.time, () => reconcileRollupBackfills(tenantId, getDI().getRollupBackfillDeps()));
  },
);

/** Uma rodada por gravação no job; a rodada fecha gravando o cursor, e é essa gravação que dispara a seguinte. */
export const runRollupBackfill = onDocumentWritten(
  {
    document: `tenants/{tenantId}/${ROLLUP_BACKFILL_COLLECTION}/{collection}`,
    region: REGION,
    retry: true,
    timeoutSeconds: 300,
    ...EVENT_TRIGGER_CPU,
  },
  async (event) => {
    if (!event.data?.after.exists) return;
    if (isTooOld(event.time, MAX_BACKFILL_EVENT_AGE_MS)) return;

    const { tenantId, collection } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runRollupBackfillRound(tenantId, collection, getDI().getRollupBackfillDeps());
  },
);
