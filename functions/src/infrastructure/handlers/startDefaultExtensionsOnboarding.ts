import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getDI } from '../di/container';
import { domainErrorCode, DomainError } from '../../domain/errors/DomainError';
import { requireMemberSession } from './shared/requirePermission';

/**
 * O portão das extensões padrão chama isto ao abrir: retoma a instalação no servidor se ela parou no
 * meio (#59, fase 3). O nome ficou o de quando o navegador instalava e isto abria a janela do plano
 * (#28) — o portão de um bundle anterior ainda o chama, e encontra a mesma porta.
 */
export const startDefaultExtensionsOnboarding = onCall(
  { region: 'southamerica-east1', cors: true },
  async (request): Promise<{ running: boolean }> => {
    if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    const { tenantId } = (request.data ?? {}) as { tenantId?: unknown };
    if (typeof tenantId !== 'string' || tenantId === '') {
      throw new HttpsError('invalid-argument', '@core.automation/handler.tenant.missing');
    }
    try {
      await requireMemberSession(tenantId, request.auth);
      return await getDI().getResumeDefaultExtensionsOnboardingUseCase().execute(tenantId);
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      const code = domainErrorCode(error);
      if (code) throw new HttpsError(code, (error as DomainError).message, (error as DomainError).params);
      logger.error(`[startDefaultExtensionsOnboarding] failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new HttpsError('internal', '@core.marketplace/default.onboarding.start-failed');
    }
  },
);
