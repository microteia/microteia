import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { IUserRepository } from '../repositories/IUserRepository';
import type { CreateAuditLogUseCase } from './CreateAuditLogUseCase';
import { invalidArgument, notFound, permissionDenied } from '../errors/DomainError';

export interface SetOrganizationSuspendedInput {
  tenantId: unknown;
  suspended: unknown;
  actor: { userId: string; userName: string; photoURL: string };
}

export type SetOrganizationSuspendedUseCase = {
  execute: (input: SetOrganizationSuspendedInput) => Promise<{ changed: boolean }>;
};

/**
 * Suspende ou reativa um escritório (#121) — só o administrador GLOBAL, como abrir um escritório.
 *
 * Suspender não apaga nada: o escritório deixa de conceder acesso a qualquer membro (o dono incluído),
 * fecha o portal e para o trabalho do servidor; reativar devolve tudo como estava. É também o passo
 * obrigatório antes de excluir, e por isso o dono não suspende o próprio escritório: seria o primeiro
 * passo de uma exclusão que não é dele.
 */
export const makeSetOrganizationSuspendedUseCase = (deps: {
  tenants: Pick<ITenantRepository, 'getById' | 'setSuspended'>;
  users: Pick<IUserRepository, 'getUserRole'>;
  audit: CreateAuditLogUseCase;
}): SetOrganizationSuspendedUseCase => ({
  execute: async ({ tenantId, suspended, actor }) => {
    if ((await deps.users.getUserRole(actor.userId)) !== 'SYSTEM') {
      throw permissionDenied('@core.tenant/organization.suspend.system-only');
    }
    if (typeof tenantId !== 'string' || tenantId === '' || typeof suspended !== 'boolean') {
      throw invalidArgument('@core.tenant/organization.suspend.invalid');
    }
    const tenant = await deps.tenants.getById(tenantId);
    if (!tenant) throw notFound('@core.workspace/tenant.not-found');

    const changed = await deps.tenants.setSuspended(tenantId, suspended, actor.userId);
    if (!changed) return { changed };

    await deps.audit.execute({
      tenantId,
      ...actor,
      action: 'UPDATE',
      type: 'AUDIT',
      severity: 'HIGH',
      entity: 'Tenant',
      entityId: tenantId,
      title: suspended ? '@core.tenant/organization.audit.suspended.title' : '@core.tenant/organization.audit.reactivated.title',
      text: suspended ? '@core.tenant/organization.audit.suspended.text' : '@core.tenant/organization.audit.reactivated.text',
      textParams: { name: tenant.name },
    });
    return { changed };
  },
});
