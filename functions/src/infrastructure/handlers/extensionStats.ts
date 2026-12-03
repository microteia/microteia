import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getDI } from '../di/container';
import { countsAsCatalogInstall } from '../../domain/services/extensionStats';
import { RETRIED_EVENT_OPTIONS, runRetriedEvent } from './shared/retriedEvent';

/**
 * Toda escrita na cópia instalada reconta — não só criar e apagar. É o que deixa a contagem se
 * corrigir sozinha: ligar, desligar ou atualizar uma extensão também conferem o marcador do
 * escritório, e a recontagem é idempotente.
 */
export const countExtensionInstalls = onDocumentWritten(
  { document: 'tenants/{tenantId}/installed_extensions/{extensionId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    const after = event.data?.after;
    const installed = Boolean(after?.exists) && countsAsCatalogInstall(after?.data());
    await runRetriedEvent('extension-stats', `${event.params.tenantId}/${event.params.extensionId}`, event.time, () =>
      getDI().getRecountExtensionInstallsUseCase().execute({
        pluginId: event.params.extensionId,
        tenantId: event.params.tenantId,
        installed,
      }));
  },
);

/** Um voto gravado, trocado ou retirado: a média é recalculada do zero, pelo agregado do servidor. */
export const aggregateExtensionRatings = onDocumentWritten(
  { document: 'extension_stats/{extensionId}/ratings/{userId}', ...RETRIED_EVENT_OPTIONS },
  async (event) => {
    await runRetriedEvent('extension-stats', event.params.extensionId, event.time, () =>
      getDI().getRecountExtensionRatingsUseCase().execute(event.params.extensionId));
  },
);
