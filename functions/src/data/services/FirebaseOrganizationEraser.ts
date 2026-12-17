import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { Bucket } from '@google-cloud/storage';
import type { OrganizationEraser } from '../../domain/usecases/SweepDeletedOrganizationsUseCase';
import { assistantUploadsPrefix } from '../../domain/schema/assistant/assistantFile';
import { AUDIT_RETENTION_COLLECTION } from '../../domain/schema/auditRetention';
import { MEMBER_MFA_POLICY_COLLECTION } from '../../domain/schema/memberMfa';
import { PORTAL_INVITE_RATES_COLLECTION, PORTAL_INVITES_COLLECTION } from '../../domain/schema/portalCollections';

const BATCH_LIMIT = 400;

/**
 * Apaga um escritório inteiro (#121), na ordem que deixa o resto sempre coerente se a função parar no
 * meio — a varredura seguinte recomeça e cada passo é idempotente:
 *
 * 1. tira o escritório de `users/{uid}.tenantIds` de cada membro — some do seletor de quem participava;
 * 2. apaga os documentos-raiz com o id dele (retenção da auditoria, política de segundo fator, cota de
 *    convites) e o tira dos convites do portal;
 * 3. apaga o prefixo dele no Storage, e a parte dele na pasta de arquivos do assistente;
 * 4. apaga cada subcoleção e, por último, o próprio escritório — é a exclusão dele que dispara a auditoria
 *    CRITICAL, e enquanto ele existe a marca `deleting` cala os gatilhos dos documentos apagados.
 *
 * A auditoria raiz (`auditLogs`) e o arquivo dela no bucket ficam: são o registro do que aconteceu.
 */
export class FirebaseOrganizationEraser implements OrganizationEraser {
  constructor(private readonly db: Firestore, private readonly bucket: Bucket) {}

  async erase(tenantId: string): Promise<void> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);

    const members = await tenantRef.collection('members').get();
    const userIds = members.docs.map((doc) => (typeof doc.get('userId') === 'string' ? doc.get('userId') as string : doc.id));
    for (let start = 0; start < userIds.length; start += BATCH_LIMIT) {
      const refs = userIds.slice(start, start + BATCH_LIMIT).map((userId) => this.db.collection('users').doc(userId));
      const snaps = await this.db.getAll(...refs);
      const batch = this.db.batch();
      snaps.filter((snap) => snap.exists).forEach((snap) => batch.update(snap.ref, { tenantIds: FieldValue.arrayRemove(tenantId) }));
      await batch.commit();
    }

    await Promise.all([AUDIT_RETENTION_COLLECTION, MEMBER_MFA_POLICY_COLLECTION, PORTAL_INVITE_RATES_COLLECTION]
      .map((collection) => this.db.collection(collection).doc(tenantId).delete()));
    const invites = await this.db.collection(PORTAL_INVITES_COLLECTION).where('tenantIds', 'array-contains', tenantId).get();
    for (let start = 0; start < invites.docs.length; start += BATCH_LIMIT) {
      const batch = this.db.batch();
      invites.docs.slice(start, start + BATCH_LIMIT).forEach((invite) => batch.update(invite.ref, { tenantIds: FieldValue.arrayRemove(tenantId) }));
      await batch.commit();
    }

    await this.bucket.deleteFiles({ prefix: `tenants/${tenantId}/` });
    await this.bucket.deleteFiles({ prefix: assistantUploadsPrefix(tenantId) });

    for (const collection of await tenantRef.listCollections()) {
      await this.db.recursiveDelete(collection);
    }
    await tenantRef.delete();
  }
}
