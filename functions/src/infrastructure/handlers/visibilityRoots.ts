import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { VISIBILITY_ROOT_JOBS_COLLECTION } from '../../domain/schema/memberVisibility';
import { reconcileVisibilityRoots, runVisibilityRootRound } from '../../domain/services/visibilityRootBackfill';
import { SCHEMA_CHANGE_TRIGGER_OPTIONS, runSchemaChangeReconciler } from './shared/schemaChangeTrigger';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const REGION = 'southamerica-east1';

/** O mesmo teto dos outros backfills: uma rodada que falha sempre igual não vira custo sem fim. */
const MAX_EVENT_AGE_MS = 15 * 60_000;

/**
 * A porta automática do carimbo da raiz (#66): toda gravação de tela confere se alguma coleção passou a
 * herdar a visibilidade, ou mudou de onde herda, e põe a passada em marcha. Vem da DECLARAÇÃO, e não da
 * instalação — a extensão, o Form Design e o Console mudam a tela por caminhos diferentes.
 */
export const reconcileVisibilityRootsOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', ...SCHEMA_CHANGE_TRIGGER_OPTIONS },
  async (event) => {
    const { tenantId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    await runSchemaChangeReconciler('visibility-root', tenantId, event.time, () => reconcileVisibilityRoots(tenantId, getDI().getVisibilityRootDeps()));
  },
);

/**
 * Uma rodada por gravação no job — da passada de uma coleção ou da propagação de um registro (#71); a
 * rodada fecha gravando o avanço, e é essa gravação que acorda a
 * seguinte. A que falha é reentregue (`retry`); a que passou do teto de idade é acordada pela próxima
 * conferência.
 */
export const runVisibilityRootJob = onDocumentWritten(
  {
    document: `tenants/{tenantId}/${VISIBILITY_ROOT_JOBS_COLLECTION}/{jobId}`,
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
    await runVisibilityRootRound(tenantId, jobId, typeof round === 'number' ? round : 0, getDI().getVisibilityRootDeps());
  },
);
