import type { Auth } from 'firebase-admin/auth';
import type { AccountSignInSwitch } from '../../domain/usecases/SetUserDisabledUseCase';

/**
 * A conta no Firebase Auth. Desligar não derruba o token de identidade já emitido — ele vale até uma
 * hora —, por isso a revogação vem junto: ela impede a renovação, e é o que põe prazo na sessão aberta.
 * A conta que só existe no Firestore (o Auth apagado à parte) não tem o que desligar.
 */
export class FirebaseAccountSignInSwitch implements AccountSignInSwitch {
  constructor(private readonly auth: Auth) {}

  async setDisabled(userId: string, disabled: boolean): Promise<void> {
    try {
      await this.auth.updateUser(userId, { disabled });
      if (disabled) await this.auth.revokeRefreshTokens(userId);
    } catch (error) {
      if ((error as { code?: string }).code === 'auth/user-not-found') return;
      throw error;
    }
  }
}
