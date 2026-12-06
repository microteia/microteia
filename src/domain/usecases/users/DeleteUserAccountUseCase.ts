import type { IUserRepository, OwnedOrganizationResolution } from '../../repositories/IUserRepository';

export type DeleteUserAccountUseCase = {
  execute: (userId: string, organizations: Record<string, OwnedOrganizationResolution>) => Promise<void>;
};

export const makeDeleteUserAccountUseCase = (repo: IUserRepository): DeleteUserAccountUseCase => ({
  execute: (userId, organizations) => repo.deleteAccount(userId, organizations),
});
