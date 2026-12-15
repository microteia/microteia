import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { getDb } from '../firebase/initFirebase';
import { SCHEMA_REVISION_FIELD, schemaRevisionPath } from '../../data/services/schemaRevision';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { RETRIED_EVENT_OPTIONS, isTooOldToRetry } from './shared/retriedEvent';

/**
 * Sobe o carimbo da declaração a cada gravação de tela (#58). Gatilho próprio, e não um passo dos
 * outros três que escutam `screenDefinitions`: a falha de um recálculo não pode deixar as instâncias
 * presas na tela de antes. O incremento não é idempotente, e não precisa ser — um número a mais custa
 * uma releitura, nunca uma tela velha.
 *
 * O carimbo perdido custava no máximo o TTL do cache, quando toda instância relia as coleções. Desde a #150
 * as listas e as máscaras vêm do índice gravado para o carimbo atual, e perdê-lo as deixaria velhas até o
 * índice vencer (`SCHEMA_INDEX_MAX_AGE_MS`) — daí a insistência pelo teto comum da reentrega.
 */
const stamp = async (event: { time: string; params: { tenantId: string } }): Promise<void> => {
  if (isTooOldToRetry(event.time)) return;
  if (await isOrganizationGone(event.params.tenantId)) return;
  await getDb().doc(schemaRevisionPath(event.params.tenantId)).set(
    { [SCHEMA_REVISION_FIELD]: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
};

export const stampSchemaRevisionOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', ...RETRIED_EVENT_OPTIONS },
  stamp,
);

/**
 * O mesmo carimbo, a cada gravação de extensão instalada (#59, fase 3) — instalar, atualizar, ligar,
 * desligar, confiar no código. É o que `InstalledExtensionCache` lê: a tradução que um pacote de idioma
 * acabou de trazer, a function que a extensão reivindica, o acesso de agente que ela habilita. Os caches
 * de tela também releem, e é de propósito: uma releitura a mais custa menos que um segundo carimbo.
 */
export const stampSchemaRevisionOnExtensionChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/installed_extensions/{pluginId}', ...RETRIED_EVENT_OPTIONS },
  stamp,
);

/**
 * E a cada gravação de lista (#150). Enquanto toda carga relia `lookupDefinitions`, a lista nova esperava só
 * o TTL; agora ela vem do índice, que só deixa de valer quando o carimbo anda.
 */
export const stampSchemaRevisionOnLookupChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/lookupDefinitions/{lookupCollection}', ...RETRIED_EVENT_OPTIONS },
  stamp,
);
