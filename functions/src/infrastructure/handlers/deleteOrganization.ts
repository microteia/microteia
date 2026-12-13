import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { domainErrorCode, DomainError } from '../../domain/errors/DomainError';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const REGION = 'southamerica-east1';

/**
 * Pede a exclusão de um escritório suspenso (#121), em Gestão de Acessos › Escritórios. Só o `SYSTEM`, com o
 * nome digitado. Só marca: quem apaga é `sweepDeletedOrganizations`.
 */
export const deleteOrganization = onCall({ region: REGION, cors: true }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
  const data = (request.data ?? {}) as Record<string, unknown>;
  const actorId = request.auth.uid;
  try {
    const result = await getDI().getDeleteOrganizationUseCase().execute({ tenantId: data.tenantId, confirmName: data.confirmName, actorId });
    if (result.started) logger.info(`[deleteOrganization] ${String(data.tenantId)} marked by ${actorId}`);
    return result;
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    const code = domainErrorCode(error);
    if (code) throw new HttpsError(code, (error as DomainError).message, (error as DomainError).params);
    logger.error(`[deleteOrganization] failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new HttpsError('internal', '@core.tenant/organization.delete.failed');
  }
});

/**
 * Apaga os escritórios marcados. A cada cinco minutos: a marca espera três antes de valer, e um escritório
 * grande que não couber nos nove minutos da função continua na passada seguinte.
 */
export const sweepDeletedOrganizations = onSchedule(
  { schedule: 'every 5 minutes', region: REGION, timeoutSeconds: 540, memory: '1GiB', ...EVENT_TRIGGER_CPU },
  async () => {
    const { erased, waiting } = await getDI().getSweepDeletedOrganizationsUseCase().execute();
    if (erased.length > 0 || waiting > 0) {
      logger.info(`[sweepDeletedOrganizations] erased ${erased.length} (${erased.join(', ')}), waiting ${waiting}`);
    }
  },
);
