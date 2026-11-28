import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { requirePermission } from './shared/requirePermission';
import { PERMISSION_AUTOMATION_MANAGE } from '../../domain/schema/access';
import type { WorkflowParameter } from '../../domain/entities/Workflow';
import { ScriptParamsRefusal, runTenantScript } from '../workflow/sandbox/runTenantScript';

interface RunScriptRequest {
  tenantId: string;
  compiledJs: string;
  inputParams?: WorkflowParameter[];
  providedParams?: Record<string, unknown>;
}

export const runScript = onCall(
  { region: 'southamerica-east1', cors: true },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    }

    const { tenantId, compiledJs, inputParams, providedParams } = request.data as RunScriptRequest;

    if (!tenantId) {
      throw new HttpsError('invalid-argument', '@core.automation/handler.tenant.missing');
    }
    if (!compiledJs || !compiledJs.trim()) {
      throw new HttpsError('invalid-argument', '@core.automation/script.error.empty');
    }

    // Depurar é AUTORIA: o código vem do cliente, não de um script salvo, e o sandbox lê e grava como
    // automação. Com `automation.run` bastava executar automações para mandar código próprio contra
    // qualquer coleção (GHSA-r7pr-g57x-rgcp).
    const actorPermissions = await requirePermission(tenantId, request.auth, PERMISSION_AUTOMATION_MANAGE);

    try {
      return await runTenantScript({
        tenantId,
        userId: request.auth.uid,
        permissions: actorPermissions,
        compiledJs,
        inputParams: inputParams ?? [],
        providedParams: providedParams ?? {},
      });
    } catch (error) {
      if (error instanceof ScriptParamsRefusal) {
        throw new HttpsError('invalid-argument', error.message, { messageParams: error.messageParams });
      }
      throw error;
    }
  },
);
