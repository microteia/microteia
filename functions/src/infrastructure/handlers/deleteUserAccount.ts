import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { domainErrorCode, DomainError } from '../../domain/errors/DomainError';

/**
 * Exclui uma conta (#121), em Gestão de Acessos › Usuários. Só o `SYSTEM`, nunca a própria, e com o
 * destino de cada escritório de que a conta é dona no mesmo pedido.
 */
export const deleteUserAccount = onCall({ region: 'southamerica-east1', cors: true, timeoutSeconds: 300 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
  const data = (request.data ?? {}) as Record<string, unknown>;
  const actorId = request.auth.uid;
  try {
    const di = getDI();
    const resolved = await di.getUserProfileLookupService().resolveActor(actorId);
    const result = await di.getDeleteUserAccountUseCase().execute({
      userId: data.userId,
      organizations: data.organizations,
      actor: { userId: actorId, userName: resolved.name, photoURL: resolved.photoURL },
    });
    logger.info(`[deleteUserAccount] ${String(data.userId)} deleted by ${actorId}: ${result.transferred} transferred, ${result.deleted} organization(s) deleted`);
    return result;
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    const code = domainErrorCode(error);
    if (code) throw new HttpsError(code, (error as DomainError).message, (error as DomainError).params);
    logger.error(`[deleteUserAccount] failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new HttpsError('internal', '@core.tenant/account.delete.failed');
  }
});
