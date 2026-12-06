import type { ITenantRepository } from '../repositories/ITenantRepository';
import type { IUserRepository } from '../repositories/IUserRepository';
import type { TransferOrganizationOwnershipUseCase } from './TransferOrganizationOwnershipUseCase';
import type { SetOrganizationSuspendedUseCase } from './SetOrganizationSuspendedUseCase';
import type { AccountSignInSwitch } from './SetUserDisabledUseCase';
import { failedPrecondition, invalidArgument, notFound, permissionDenied } from '../errors/DomainError';

/** Apaga o que é da PESSOA: dentro de um escritório que continua, e depois a conta em si. */
export interface AccountEraser {
  /** Os itens pessoais dela no escritório: relatórios, conversas do assistente, downloads, avisos e preferências. */
  erasePersonalItems(tenantId: string, userId: string): Promise<void>;
  /** A conta: perfil, apelido, segundo fator, `users/{uid}` com os aparelhos de push, e a entrada no Auth. */
  eraseAccount(userId: string): Promise<void>;
}

/** O que fazer com cada escritório de que a conta é dona: passar a um membro, ou excluir junto. */
export type OwnedOrganizationResolution = { transferTo: string } | { delete: true };

export interface DeleteUserAccountInput {
  userId: unknown;
  organizations: unknown;
  actor: { userId: string; userName: string; photoURL: string };
}

export type DeleteUserAccountUseCase = {
  execute: (input: DeleteUserAccountInput) => Promise<{ transferred: number; deleted: number }>;
};

const resolutionOf = (value: unknown, userId: string): OwnedOrganizationResolution | null => {
  if (value === null || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (record.delete === true) return { delete: true };
  if (typeof record.transferTo === 'string' && record.transferTo !== '' && record.transferTo !== userId) {
    return { transferTo: record.transferTo };
  }
  return null;
};

/**
 * Exclui uma conta (#121) — só o administrador GLOBAL, e nunca a própria.
 *
 * O escritório nunca fica sem dono: a conta que é dona de algum só é excluída quando o MESMO pedido diz o
 * que fazer com cada um — passar a um membro (a transferência da fase 1, auditada) ou excluir junto (o
 * escritório é suspenso e marcado, e a varredura o apaga). O caso de teste comum é o dono que é o único
 * membro: "excluir a conta e o escritório dela" é uma ação só.
 *
 * A ordem é a que deixa o resto coerente se algo falhar no meio:
 * 1. a entrada é desligada antes de tudo — nenhuma sessão nova começa enquanto a conta é desmontada;
 * 2. as transferências, que podem ser recusadas (o alvo deixou de ser membro) e então param tudo, com a conta
 *    ainda inteira — e com a entrada religada, se ela estava ligada: a recusa deixava a pessoa sem
 *    conseguir entrar e a lista ainda dizendo "Ativa", porque só o Auth tinha sido desligado;
 * 3. os escritórios a excluir;
 * 4. em cada escritório que continua, os itens pessoais e a participação (`removeMember`, que mantém o
 *    `memberCount` certo e audita a saída);
 * 5. a conta.
 *
 * Os registros que apontam para a pessoa ficam, e mostram o valor órfão sinalizado que já mostram hoje.
 */
export const makeDeleteUserAccountUseCase = (deps: {
  users: Pick<IUserRepository, 'getUserRole' | 'exists' | 'getTenantIds' | 'isDisabled'>;
  tenants: Pick<ITenantRepository, 'listOwnedBy' | 'markDeleting' | 'removeMember'>;
  transfer: TransferOrganizationOwnershipUseCase;
  suspend: SetOrganizationSuspendedUseCase;
  accounts: AccountSignInSwitch;
  eraser: AccountEraser;
}): DeleteUserAccountUseCase => ({
  execute: async ({ userId, organizations, actor }) => {
    if ((await deps.users.getUserRole(actor.userId)) !== 'SYSTEM') {
      throw permissionDenied('@core.tenant/account.delete.system-only');
    }
    if (typeof userId !== 'string' || userId === '' || (organizations !== undefined && (organizations === null || typeof organizations !== 'object'))) {
      throw invalidArgument('@core.tenant/account.delete.invalid');
    }
    if (userId === actor.userId) throw failedPrecondition('@core.tenant/account.delete.self');
    if (!(await deps.users.exists(userId))) throw notFound('@core.tenant/account.not-found');

    const requested = (organizations ?? {}) as Record<string, unknown>;
    const owned = (await deps.tenants.listOwnedBy(userId)).filter((tenant) => !tenant.deleting);
    const plan = owned.map((tenant) => ({ ...tenant, resolution: resolutionOf(requested[tenant.tenantId], userId) }));
    const unresolved = plan.filter((entry) => entry.resolution === null);
    if (unresolved.length > 0) {
      throw failedPrecondition('@core.tenant/account.delete.unresolved', {
        organizations: unresolved.map((entry) => entry.name).join(', '),
      });
    }

    const wasDisabled = await deps.users.isDisabled(userId);
    await deps.accounts.setDisabled(userId, true);

    let transferred = 0;
    try {
      for (const entry of plan) {
        if (entry.resolution && 'transferTo' in entry.resolution) {
          await deps.transfer.execute({ tenantId: entry.tenantId, newOwnerId: entry.resolution.transferTo, actor });
          transferred += 1;
        }
      }
    } catch (error) {
      if (!wasDisabled) await deps.accounts.setDisabled(userId, false);
      throw error;
    }

    const deleting = new Set<string>();
    for (const entry of plan) {
      if (entry.resolution && 'delete' in entry.resolution) {
        if (!entry.suspended) await deps.suspend.execute({ tenantId: entry.tenantId, suspended: true, actor });
        await deps.tenants.markDeleting(entry.tenantId, actor.userId);
        deleting.add(entry.tenantId);
      }
    }

    for (const tenantId of await deps.users.getTenantIds(userId)) {
      if (deleting.has(tenantId)) continue;
      await deps.eraser.erasePersonalItems(tenantId, userId);
      await deps.tenants.removeMember(tenantId, userId, actor.userId);
    }

    await deps.eraser.eraseAccount(userId);
    return { transferred, deleted: deleting.size };
  },
});
