import type { IUserRepository } from '../repositories/IUserRepository';
import type { ITenantMemberRepository } from '../repositories/ITenantMemberRepository';
import { failedPrecondition, invalidArgument, notFound, permissionDenied } from '../errors/DomainError';

/** A conta no provedor de identidade: desligar impede sessão nova; revogar derruba a renovação da aberta. */
export interface AccountSignInSwitch {
  setDisabled(userId: string, disabled: boolean): Promise<void>;
}

export interface SetUserDisabledInput {
  userId: unknown;
  disabled: unknown;
  actorId: string;
}

export type SetUserDisabledUseCase = {
  execute: (input: SetUserDisabledInput) => Promise<{ changed: boolean }>;
};

/**
 * Desativa ou reativa uma conta (#121) — só o administrador GLOBAL, em Gestão de Acessos › Usuários.
 *
 * Desativar não apaga nada: a conta deixa de entrar, deixa de ser `SYSTEM` e é suspensa em todo
 * escritório de que participa; reativar devolve tudo. Ninguém desativa a PRÓPRIA conta — e é isso que
 * garante que sempre resta um `SYSTEM` ativo: quem desativa é um, e não pode ser o alvo.
 *
 * Os escritórios de que a conta é DONA continuam ativos para os outros membros, e a posse não muda
 * sozinha: passá-la a outro membro é uma decisão, tomada em Gestão de Acessos › Escritórios.
 *
 * Os três passos (documento da conta, membros, provedor de identidade) rodam mesmo quando o primeiro
 * acha a conta já no estado pedido: é o que faz repetir o pedido completar um que caiu no meio.
 */
export const makeSetUserDisabledUseCase = (deps: {
  users: Pick<IUserRepository, 'getUserRole' | 'setDisabled'>;
  members: Pick<ITenantMemberRepository, 'setAccountDisabled'>;
  accounts: AccountSignInSwitch;
}): SetUserDisabledUseCase => ({
  execute: async ({ userId, disabled, actorId }) => {
    if ((await deps.users.getUserRole(actorId)) !== 'SYSTEM') {
      throw permissionDenied('@core.tenant/account.disable.system-only');
    }
    if (typeof userId !== 'string' || userId === '' || typeof disabled !== 'boolean') {
      throw invalidArgument('@core.tenant/account.disable.invalid');
    }
    if (disabled && userId === actorId) throw failedPrecondition('@core.tenant/account.disable.self');

    const result = await deps.users.setDisabled(userId, disabled, actorId);
    if (!result) throw notFound('@core.tenant/account.not-found');

    await deps.members.setAccountDisabled(result.tenantIds, userId, disabled);
    await deps.accounts.setDisabled(userId, disabled);
    return { changed: result.changed };
  },
});
