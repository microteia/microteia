import type { AppUser, UserRole } from '../entities';

/** O destino de um escritório de que a conta excluída é dona (#121): um membro que o recebe, ou a exclusão junto. */
export type OwnedOrganizationResolution = { transferTo: string } | { delete: true };

export interface IUserRepository {
  getCurrentUserProfile(userId: string): Promise<AppUser | null>;
  /**
   * Aguarda o provisionamento do usuário (users/{uid} + primeiro tenant) feito pela
   * Cloud Function onUserCreated (Admin SDK) logo após o cadastro no Firebase Auth.
   * O client não cria mais o próprio documento — só espera ele aparecer.
   */
  waitForProvisioning(userId: string, timeoutMs?: number): Promise<AppUser>;
  getUserByEmail(email: string): Promise<AppUser | null>;
  getUsers(): Promise<AppUser[]>;
  updateUserRole(userId: string, role: UserRole): Promise<void>;
  /** Desativa ou reativa a conta (#121) — pela callable `setUserDisabled`, só o `SYSTEM`. */
  setDisabled(userId: string, disabled: boolean): Promise<void>;
  /**
   * Exclui a conta (#121) — pela callable `deleteUserAccount`, só o `SYSTEM`. `organizations` diz o destino de
   * cada escritório de que ela é dona; o servidor recusa se faltar algum.
   */
  deleteAccount(userId: string, organizations: Record<string, OwnedOrganizationResolution>): Promise<void>;
  /** Acompanha a desativação da PRÓPRIA conta, para a sessão aberta terminar na hora. */
  subscribeDisabled(userId: string, onChange: (disabled: boolean) => void, onError: (error: Error) => void): () => void;
}
