import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { getDb } from '../firebase/initFirebase';
import { SCHEMA_CACHE_TTL_MS, SCHEMA_REVISION_FIELD, schemaRevisionPath } from '../../data/services/schemaRevision';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

/**
 * Passado o TTL do cache, toda instância já relê a tela por conta própria: refazer o carimbo depois
 * disso não muda nada, e só a entrega dentro dessa janela vale a insistência do `retry`.
 */
const MAX_EVENT_AGE_MS = SCHEMA_CACHE_TTL_MS;

/**
 * Sobe o carimbo da declaração a cada gravação de tela (#58). Gatilho próprio, e não um passo dos
 * outros três que escutam `screenDefinitions`: a falha de um recálculo não pode deixar as instâncias
 * presas na tela de antes. O incremento não é idempotente, e não precisa ser — um número a mais custa
 * uma releitura, nunca uma tela velha.
 */
const stamp = async (event: { time: string; params: { tenantId: string } }): Promise<void> => {
  if (Date.now() - new Date(event.time).getTime() > MAX_EVENT_AGE_MS) return;
  if (await isOrganizationGone(event.params.tenantId)) return;
  await getDb().doc(schemaRevisionPath(event.params.tenantId)).set(
    { [SCHEMA_REVISION_FIELD]: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
};

export const stampSchemaRevisionOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', region: 'southamerica-east1', retry: true, ...EVENT_TRIGGER_CPU },
  stamp,
);

/**
 * O mesmo carimbo, a cada gravação de extensão instalada (#59, fase 3) — instalar, atualizar, ligar,
 * desligar, confiar no código. É o que `InstalledExtensionCache` lê: a tradução que um pacote de idioma
 * acabou de trazer, a function que a extensão reivindica, o acesso de agente que ela habilita. Os caches
 * de tela também releem, e é de propósito: uma releitura a mais custa menos que um segundo carimbo.
 */
export const stampSchemaRevisionOnExtensionChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/installed_extensions/{pluginId}', region: 'southamerica-east1', retry: true, ...EVENT_TRIGGER_CPU },
  stamp,
);
