import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { getWorkflowEventPrefix } from '../../domain/services/workflowEventEntities';
import {
  AGGREGATE_EVENT_MAX_AGE_MS,
  recomputeAggregatesForChildChange,
} from '../../domain/services/recomputeAggregates';
import { isBookkeepingWrite } from '../../domain/services/recordBookkeeping';
import { isOrganizationGone } from '../organization/organizationSuspension';

/**
 * Mantém os campos agregados do PAI em dia quando um registro FILHO muda.
 *
 * Trigger próprio, e não um passo dentro de publishWorkflowEventOnEntityChange, para que uma falha
 * no agregado não derrube a publicação de eventos de workflow (e vice-versa).
 *
 * A cascata termina sozinha porque o recompute é idempotente: sem diferença real no valor, nada é
 * gravado, e sem gravação o `.saved` do pai não dispara. Ciclos entre telas são recusados na autoria.
 *
 * Com `retry` (#80): a falha era só registrada, e a instância derrubada por memória no meio de uma
 * rajada levava junto os recálculos em curso — o pai ficava com um total que não batia com os filhos
 * até outro filho mudar. Refazer é seguro pela mesma idempotência: o pai já certo não é regravado, e
 * por isso a reentrega também não republica nada.
 *
 * A memória e a concorrência por instância são da rajada: cada invocação lê os irmãos do filho, e
 * oitenta delas dividindo 256 MiB foi o que estourou.
 */
export const recomputeAggregatesOnEntityChange = onDocumentWritten(
  {
    document: 'tenants/{tenantId}/{collection}/{docId}',
    region: 'southamerica-east1',
    retry: true,
    memory: '512MiB',
    concurrency: 20,
  },
  async (event) => {
    const { tenantId, collection, docId } = event.params;
    if (await isOrganizationGone(tenantId)) return;
    if (!getWorkflowEventPrefix(collection)) return;
    if (Date.now() - new Date(event.time).getTime() > AGGREGATE_EVENT_MAX_AGE_MS) {
      console.error(
        `[aggregate] Entrega de ${tenantId}/${collection}/${docId} abandonada depois de ${AGGREGATE_EVENT_MAX_AGE_MS / 60_000} min de falhas; a varredura do relógio recalcula o pai.`,
      );
      return;
    }

    const before = event.data?.before;
    const after = event.data?.after;
    const beforeData = before?.exists ? (before.data() as Record<string, unknown>) : null;
    const afterData = after?.exists ? (after.data() as Record<string, unknown>) : null;
    if (!beforeData && !afterData) return;
    if (isBookkeepingWrite(beforeData, afterData)) return;

    await recomputeAggregatesForChildChange(
      tenantId,
      collection,
      beforeData,
      afterData,
      getDI().getAggregateRecomputeDeps(),
    );
  },
);
