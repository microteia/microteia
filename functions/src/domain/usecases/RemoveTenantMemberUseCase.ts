import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { ITenantMemberRepository } from '../repositories/ITenantMemberRepository';
import type { IUserRepository } from '../repositories/IUserRepository';
import { failedPrecondition, permissionDenied } from '../errors/DomainError';
import { PERMISSION_MEMBERS_MANAGE, grants } from '../schema/access';

export type RemoveTenantMemberUseCase = {
  execute: (tenantId: string, userId: string, requesterId: string) => Promise<void>;
};

export const makeRemoveTenantMemberUseCase = (
  tenantRepo: ITenantRepository,
  tenantMemberRepo: ITenantMemberRepository,
  userRepo: IUserRepository,
): RemoveTenantMemberUseCase => ({
  execute: async (tenantId, userId, requesterId) => {
    const granted = await tenantMemberRepo.getMemberPermissions(tenantId, requesterId);
    if (!grants(granted, PERMISSION_MEMBERS_MANAGE)) {
      const globalRole = await userRepo.getUserRole(requesterId);
      if (globalRole !== 'SYSTEM') {
        throw permissionDenied('@core.tenant/member.remove.admin-only');
      }
    }

    // A tela já escondia o botão; o servidor não recusava, e o escritório ficava com um dono que não é
    // membro. Tirar o dono é transferir a posse antes (#121).
    const tenant = await tenantRepo.getById(tenantId);
    if (tenant?.ownerId === userId) throw failedPrecondition('@core.tenant/member.remove.owner');

    await tenantRepo.removeMember(tenantId, userId, requesterId);
  },
});
