import type { Auth } from 'firebase-admin/auth';
import type { Firestore, Query } from 'firebase-admin/firestore';
import type { AccountEraser } from '../../domain/usecases/DeleteUserAccountUseCase';
import type { IAssistantUploadStore } from '../../domain/repositories/IAssistantUploadStore';
import { PERSONAL_REPORTS_COLLECTION } from '../../domain/schema/report/personalReport';
import { PERSONAL_AGENT_SKILLS_COLLECTION } from '../../domain/schema/agent/agentSkillStore';
import { ASSISTANT_CONVERSATIONS_COLLECTION } from '../../domain/schema/assistant/assistantConversation';
import { DOWNLOADS_COLLECTION } from '../../domain/schema/document/documentDownloads';
import { NOTIFICATION_INBOX_COLLECTION } from '../../domain/schema/notifications';
import { MFA_FACTOR_COLLECTION } from '../../domain/schema/memberMfa';

/**
 * Apaga a conta e o que é DELA (#121). Cada item pessoal é apagado com o que mora debaixo dele
 * (`recursiveDelete`: a conversa do assistente tem as mensagens), e a exclusão de cada um dispara o gatilho
 * de sempre — o download leva o arquivo dele no Storage. O `users/{uid}` vai por último no Firestore, com
 * os aparelhos de push; a entrada no Auth, depois de tudo.
 */
export class FirebaseAccountEraser implements AccountEraser {
  constructor(
    private readonly db: Firestore,
    private readonly auth: Auth,
    private readonly uploads: IAssistantUploadStore,
  ) {}

  async erasePersonalItems(tenantId: string, userId: string): Promise<void> {
    const tenant = this.db.collection('tenants').doc(tenantId);
    const owned: Query[] = [
      tenant.collection(PERSONAL_REPORTS_COLLECTION).where('ownerId', '==', userId),
      tenant.collection(PERSONAL_AGENT_SKILLS_COLLECTION).where('ownerId', '==', userId),
      tenant.collection(ASSISTANT_CONVERSATIONS_COLLECTION).where('ownerId', '==', userId),
      tenant.collection(DOWNLOADS_COLLECTION).where('ownerId', '==', userId),
      tenant.collection(NOTIFICATION_INBOX_COLLECTION).where('recipientId', '==', userId),
    ];
    for (const query of owned) {
      for (const doc of (await query.get()).docs) await this.db.recursiveDelete(doc.ref);
    }
    await this.uploads.removeAllOf(tenantId, userId);
    await tenant.collection('settings').doc(`user_${userId}`).delete();
  }

  async eraseAccount(userId: string): Promise<void> {
    const nicknames = await this.db.collection('nicknames').where('userId', '==', userId).get();
    await Promise.all([
      ...nicknames.docs.map((doc) => doc.ref.delete()),
      this.db.collection('userProfiles').doc(userId).delete(),
      this.db.collection(MFA_FACTOR_COLLECTION).doc(userId).delete(),
    ]);
    await this.db.recursiveDelete(this.db.collection('users').doc(userId));
    try {
      await this.auth.deleteUser(userId);
    } catch (error) {
      if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
    }
  }
}
