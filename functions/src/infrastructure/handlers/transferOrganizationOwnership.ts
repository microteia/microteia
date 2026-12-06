import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { domainErrorCode, DomainError } from '../../domain/errors/DomainError';
import { requireMemberSession } from './shared/requirePermission';

/**
 * Passa o escritório a outro membro (#121) — pelo dono, na aba Membros, ou pelo administrador GLOBAL,
 * em Gestão de Acessos › Escritórios. O caso de uso decide quem pode; a sessão (o segundo fator que o
 * escritório exigir do dono) é cobrada aqui, como nas outras callables de membro.
 */
export const transferOrganizationOwnership = onCall({ region: 'southamerica-east1', cors: true }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
  const data = (request.data ?? {}) as Record<string, unknown>;
  const userId = request.auth.uid;
  if (typeof data.tenantId === 'string' && data.tenantId !== '') await requireMemberSession(data.tenantId, request.auth);
  try {
    const di = getDI();
    const resolved = await di.getUserProfileLookupService().resolveActor(userId);
    return await di.getTransferOrganizationOwnershipUseCase().execute({
      tenantId: data.tenantId,
      newOwnerId: data.newOwnerId,
      actor: { userId, userName: resolved.name, photoURL: resolved.photoURL },
    });
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    const code = domainErrorCode(error);
    if (code) throw new HttpsError(code, (error as DomainError).message, (error as DomainError).params);
    logger.error(`[transferOrganizationOwnership] failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new HttpsError('internal', '@core.tenant/member.transfer.failed');
  }
});
