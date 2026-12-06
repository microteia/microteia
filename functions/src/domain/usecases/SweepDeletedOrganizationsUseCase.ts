import type { ITenantRepository } from '../repositories/ITenantRepository';
import { ORGANIZATION_DELETION_GRACE_MS } from '../schema/organizationStatus';

/** Apaga TUDO de um escritório: as pontas fora da árvore, o Storage e, por último, a árvore e o próprio escritório. */
export interface OrganizationEraser {
  erase(tenantId: string): Promise<void>;
}

export type SweepDeletedOrganizationsUseCase = {
  execute: () => Promise<{ erased: string[]; waiting: number }>;
};

/**
 * A varredura que apaga os escritórios marcados para exclusão (#121).
 *
 * Espera `ORGANIZATION_DELETION_GRACE_MS` depois da marca: é o que garante que toda instância do servidor já
 * leu `deleting` e que todo gatilho de documento vai voltar sem agir. Um escritório por vez, e o que estourar
 * o tempo da função continua na próxima passada — apagar o que sobrou é sempre o mesmo pedido. A falha de um
 * não segura os outros.
 */
export const makeSweepDeletedOrganizationsUseCase = (deps: {
  tenants: Pick<ITenantRepository, 'listDeleting'>;
  eraser: OrganizationEraser;
  now?: () => number;
  log?: (message: string) => void;
}): SweepDeletedOrganizationsUseCase => ({
  execute: async () => {
    const now = (deps.now ?? Date.now)();
    const marked = await deps.tenants.listDeleting();
    const due = marked.filter(({ deletingAt }) => deletingAt !== null && now - deletingAt >= ORGANIZATION_DELETION_GRACE_MS);
    const erased: string[] = [];
    for (const { tenantId } of due) {
      try {
        await deps.eraser.erase(tenantId);
        erased.push(tenantId);
      } catch (error) {
        deps.log?.(`[sweepDeletedOrganizations] ${tenantId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { erased, waiting: marked.length - due.length };
  },
});
