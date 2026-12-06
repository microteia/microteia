import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { domainErrorCode, DomainError } from '../../domain/errors/DomainError';

/** Suspende ou reativa um escritório (#121), em Gestão de Acessos › Escritórios. Só o `SYSTEM`. */
export const setOrganizationSuspended = onCall({ region: 'southamerica-east1', cors: true }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
  const data = (request.data ?? {}) as Record<string, unknown>;
  const userId = request.auth.uid;
  try {
    const di = getDI();
    const resolved = await di.getUserProfileLookupService().resolveActor(userId);
    return await di.getSetOrganizationSuspendedUseCase().execute({
      tenantId: data.tenantId,
      suspended: data.suspended,
      actor: { userId, userName: resolved.name, photoURL: resolved.photoURL },
    });
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    const code = domainErrorCode(error);
    if (code) throw new HttpsError(code, (error as DomainError).message, (error as DomainError).params);
    logger.error(`[setOrganizationSuspended] failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new HttpsError('internal', '@core.tenant/organization.suspend.failed');
  }
});
