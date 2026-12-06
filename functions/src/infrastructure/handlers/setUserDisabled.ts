import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { domainErrorCode, DomainError } from '../../domain/errors/DomainError';

/**
 * Desativa ou reativa uma conta (#121), em Gestão de Acessos › Usuários. Só o `SYSTEM`. A conta não
 * pertence a escritório nenhum, então a troca não entra na Auditoria de um deles: quem e quando ficam
 * no próprio `users/{uid}` (`disabledBy`, `disabledAt`) e no log da function.
 */
export const setUserDisabled = onCall({ region: 'southamerica-east1', cors: true }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
  const data = (request.data ?? {}) as Record<string, unknown>;
  const actorId = request.auth.uid;
  try {
    const result = await getDI().getSetUserDisabledUseCase().execute({ userId: data.userId, disabled: data.disabled, actorId });
    if (result.changed) logger.info(`[setUserDisabled] ${String(data.userId)} disabled=${String(data.disabled)} by ${actorId}`);
    return result;
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    const code = domainErrorCode(error);
    if (code) throw new HttpsError(code, (error as DomainError).message, (error as DomainError).params);
    logger.error(`[setUserDisabled] failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new HttpsError('internal', '@core.tenant/account.disable.failed');
  }
});
