import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { ITenantMemberRepository } from '../repositories/ITenantMemberRepository';
import type { IUserRepository } from '../repositories/IUserRepository';
import type { CreateAuditLogUseCase } from './CreateAuditLogUseCase';
import { invalidArgument, notFound, permissionDenied } from '../errors/DomainError';

export interface TransferOrganizationOwnershipInput {
  tenantId: unknown;
  newOwnerId: unknown;
  actor: { userId: string; userName: string; photoURL: string };
}

export type TransferOrganizationOwnershipUseCase = {
  execute: (input: TransferOrganizationOwnershipInput) => Promise<{ previousOwnerId: string }>;
};

/**
 * A posse do escritório muda só por aqui, e só por quem a tem ou pelo administrador GLOBAL (#121).
 *
 * Não é a permissão `members.manage`: um administrador do escritório que pudesse se tornar dono
 * ganharia o curinga sozinho, e o dono não pode perder o escritório para alguém a quem só deu um
 * perfil. O dono anterior continua membro com os perfis que já tinha — que podem ser nenhum — e é o
 * gatilho do escritório (`materializePermissionsOnTenantPlanChange`) que recompõe os dois conjuntos.
 */
export const makeTransferOrganizationOwnershipUseCase = (deps: {
  tenants: Pick<ITenantRepository, 'getById' | 'transferOwnership'>;
  members: Pick<ITenantMemberRepository, 'getMember'>;
  users: Pick<IUserRepository, 'getUserRole'>;
  audit: CreateAuditLogUseCase;
}): TransferOrganizationOwnershipUseCase => ({
  execute: async ({ tenantId, newOwnerId, actor }) => {
    if (typeof tenantId !== 'string' || tenantId === '' || typeof newOwnerId !== 'string' || newOwnerId === '') {
      throw invalidArgument('@core.tenant/member.transfer.invalid');
    }
    const tenant = await deps.tenants.getById(tenantId);
    if (!tenant) throw notFound('@core.workspace/tenant.not-found');
    if (tenant.ownerId !== actor.userId && (await deps.users.getUserRole(actor.userId)) !== 'SYSTEM') {
      throw permissionDenied('@core.tenant/member.transfer.owner-only');
    }

    const { previousOwnerId } = await deps.tenants.transferOwnership(tenantId, newOwnerId);

    const [previous, next] = await Promise.all([
      previousOwnerId ? deps.members.getMember(tenantId, previousOwnerId) : Promise.resolve(null),
      deps.members.getMember(tenantId, newOwnerId),
    ]);
    await deps.audit.execute({
      tenantId,
      ...actor,
      action: 'UPDATE',
      type: 'AUDIT',
      severity: 'HIGH',
      entity: 'Tenant',
      entityId: tenantId,
      title: '@core.tenant/member.transfer.audit.title',
      text: '@core.tenant/member.transfer.audit.text',
      textParams: {
        previous: previous?.displayName || previousOwnerId,
        next: next?.displayName || newOwnerId,
      },
    });
    return { previousOwnerId };
  },
});
