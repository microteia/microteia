import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { IUserRepository } from '../repositories/IUserRepository';
import { failedPrecondition, invalidArgument, notFound, permissionDenied } from '../errors/DomainError';

export interface DeleteOrganizationInput {
  tenantId: unknown;
  /** O nome do escritório, digitado por quem exclui — a confirmação de que é ESTE escritório. */
  confirmName: unknown;
  actorId: string;
}

export type DeleteOrganizationUseCase = {
  execute: (input: DeleteOrganizationInput) => Promise<{ started: boolean }>;
};

/**
 * Pede a exclusão de um escritório (#121) — só o administrador GLOBAL, e só de um escritório já SUSPENSO.
 *
 * Aqui só se MARCA: apagar a árvore inteira, o Storage e as pontas fora dela leva mais que uma chamada, e
 * precisa esperar que todo gatilho do servidor já tenha lido a marca. Quem apaga é a varredura
 * (`SweepDeletedOrganizationsUseCase`). A auditoria CRITICAL nasce quando o escritório some, com quem
 * marcou como autor.
 */
export const makeDeleteOrganizationUseCase = (deps: {
  tenants: Pick<ITenantRepository, 'getById' | 'markDeleting'>;
  users: Pick<IUserRepository, 'getUserRole'>;
}): DeleteOrganizationUseCase => ({
  execute: async ({ tenantId, confirmName, actorId }) => {
    if ((await deps.users.getUserRole(actorId)) !== 'SYSTEM') {
      throw permissionDenied('@core.tenant/organization.delete.system-only');
    }
    if (typeof tenantId !== 'string' || tenantId === '' || typeof confirmName !== 'string') {
      throw invalidArgument('@core.tenant/organization.delete.invalid');
    }
    const tenant = await deps.tenants.getById(tenantId);
    if (!tenant) throw notFound('@core.workspace/tenant.not-found');
    if (confirmName.trim() !== tenant.name.trim()) throw failedPrecondition('@core.tenant/organization.delete.name-mismatch');
    return { started: await deps.tenants.markDeleting(tenantId, actorId) };
  },
});
