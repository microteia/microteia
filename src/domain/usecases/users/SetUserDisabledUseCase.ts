import type { IUserRepository } from '../../repositories/IUserRepository';

export type SetUserDisabledUseCase = {
  execute: (userId: string, disabled: boolean) => Promise<void>;
};

export const makeSetUserDisabledUseCase = (repo: IUserRepository): SetUserDisabledUseCase => ({
  execute: (userId, disabled) => repo.setDisabled(userId, disabled),
});
