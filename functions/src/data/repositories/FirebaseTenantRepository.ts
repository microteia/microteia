import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { ITenantRepository, AddTenantMemberInput, CreateTenantInput } from '../../domain/repositories/ITenantRepository';
import type { Tenant } from '../../domain/entities/Tenant';
import { alreadyExists, failedPrecondition, notFound } from '../../domain/errors/DomainError';
import { ARTIFACT_PREFIX_SETTING } from '../../domain/schema/plugin/artifactPrefix';
import { ACCESS_UPGRADES } from '../../domain/schema/access';
import { ORGANIZATION_DELETING_FIELD, organizationDeletingOf, organizationStatusOf } from '../../domain/schema/organizationStatus';
import { MEMBER_ACCOUNT_DISABLED_FIELD } from '../../domain/schema/accountStatus';

/** O teto de escritas de um lote do Firestore. */
const BATCH_LIMIT = 500;

export class FirebaseTenantRepository implements ITenantRepository {
  constructor(private readonly db: Firestore) {}

  async createTenant(data: CreateTenantInput): Promise<Tenant> {
    const now = new Date();
    const ref = this.db.collection('tenants').doc();
    const payload = {
      name: data.name,
      ownerId: data.ownerId,
      email: data.email,
      phone: null,
      address: null,
      logoURL: null,
      allowedSenders: [] as string[],
      allowedSubjects: [] as string[],
      plan: data.plan,
      memberLimit: data.memberLimit,
      memberCount: 0,
      // O escritório novo não tem perfil que dependa do que o kernel exigia antes: nasce com todas.
      accessUpgrades: [...ACCESS_UPGRADES] as string[],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    // O escritório e o prefixo nascem no mesmo lote: não existe escritório sem prefixo para alguém
    // criar a primeira tela nele.
    const batch = this.db.batch();
    batch.set(ref, payload);
    batch.set(ref.collection('settings').doc('tenant'), {
      scope: 'tenant',
      values: { [ARTIFACT_PREFIX_SETTING]: data.artifactPrefix },
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: data.ownerId,
    });
    await batch.commit();
    return { id: ref.id, ...payload, createdAt: now, updatedAt: now };
  }

  async getById(tenantId: string): Promise<Tenant | null> {
    try {
      const doc = await this.db.collection('tenants').doc(tenantId).get();

      if (!doc.exists) {
        return null;
      }

      const data = doc.data()!;
      return {
        id: doc.id,
        name: data.name,
        ownerId: data.ownerId,
        email: data.email ?? null,
        phone: data.phone ?? null,
        address: data.address ?? null,
        logoURL: data.logoURL ?? null,
        allowedSenders: data.allowedSenders ?? [],
        allowedSubjects: data.allowedSubjects ?? [],
        plan: typeof data.plan === 'string' && data.plan !== '' ? data.plan : null,
        memberLimit: data.memberLimit ?? null,
        memberCount: data.memberCount ?? 0,
        accessUpgrades: Array.isArray(data.accessUpgrades) ? (data.accessUpgrades as string[]) : [],
        status: organizationStatusOf(data),
        ...(organizationDeletingOf(data) ? { deleting: true } : {}),
        createdAt: data.createdAt?.toDate() ?? new Date(),
        updatedAt: data.updatedAt?.toDate() ?? new Date(),
      };
    } catch (error) {
      console.error(`Erro ao buscar tenant ${tenantId}:`, error);
      return null;
    }
  }

  async findOwnedTenantId(ownerId: string): Promise<string | null> {
    const snapshot = await this.db.collection('tenants').where('ownerId', '==', ownerId).limit(1).get();
    return snapshot.docs[0]?.id ?? null;
  }

  async hasMember(tenantId: string, userId: string): Promise<boolean> {
    return (await this.db.collection('tenants').doc(tenantId).collection('members').doc(userId).get()).exists;
  }

  async addMemberIfWithinLimit(tenantId: string, member: AddTenantMemberInput): Promise<void> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    const memberRef = tenantRef.collection('members').doc(member.userId);

    await this.db.runTransaction(async (tx) => {
      const tenantSnap = await tx.get(tenantRef);
      if (!tenantSnap.exists) {
        throw notFound('@core.workspace/tenant.not-found');
      }
      const memberSnap = await tx.get(memberRef);
      if (memberSnap.exists) {
        throw alreadyExists('@core.tenant/member.already-member');
      }

      const data = tenantSnap.data()!;
      let count = data.memberCount as number | undefined;
      if (count === undefined) {
        // Tenant criado antes desta feature: usa a contagem real como baseline única.
        const agg = await tenantRef.collection('members').count().get();
        count = agg.data().count;
      }
      const limit = (data.memberLimit as number | null | undefined) ?? null;
      if (limit !== null && count >= limit) {
        throw new Error('MEMBER_LIMIT_REACHED');
      }

      tx.set(memberRef, {
        userId: member.userId,
        tenantId,
        roleIds: member.roleIds,
        displayName: member.displayName,
        email: member.email,
        photoURL: member.photoURL,
        addedAt: FieldValue.serverTimestamp(),
        addedBy: member.addedBy,
      });
      tx.update(tenantRef, { memberCount: count + 1, updatedAt: FieldValue.serverTimestamp() });
    });

    try {
      await this.db.collection('users').doc(member.userId).set(
        { tenantIds: FieldValue.arrayUnion(tenantId) },
        { merge: true },
      );
    } catch {
      // Non-critical: mesmo comportamento do client atual (getTenantsForUser tem fallback via collectionGroup).
    }
  }

  /**
   * Na mesma transação que confere o membro: sem ela, o novo dono poderia ser removido entre a
   * conferência e a troca, e o escritório ficaria com um dono que não é membro.
   */
  async transferOwnership(tenantId: string, newOwnerId: string): Promise<{ previousOwnerId: string }> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    const memberRef = tenantRef.collection('members').doc(newOwnerId);
    return this.db.runTransaction(async (tx) => {
      const [tenantSnap, memberSnap] = await Promise.all([tx.get(tenantRef), tx.get(memberRef)]);
      if (!tenantSnap.exists) throw notFound('@core.workspace/tenant.not-found');
      const previousOwnerId = (tenantSnap.data()?.ownerId as string | undefined) ?? '';
      if (previousOwnerId === newOwnerId) throw failedPrecondition('@core.tenant/member.transfer.already-owner');
      if (!memberSnap.exists) throw failedPrecondition('@core.tenant/member.transfer.not-member');
      if (memberSnap.get(MEMBER_ACCOUNT_DISABLED_FIELD) === true) throw failedPrecondition('@core.tenant/member.transfer.account-disabled');
      tx.update(tenantRef, { ownerId: newOwnerId, updatedAt: FieldValue.serverTimestamp() });
      return { previousOwnerId };
    });
  }

  /**
   * O escritório primeiro, numa transação que lê o estado atual; os convites depois, em lotes. O convite
   * recebe a suspensão num campo À PARTE (`organizationSuspended`): o `suspended` dele é do escritório,
   * e reativar não pode reabrir o convite que o escritório tinha suspendido.
   *
   * Os membros não são tocados aqui: quem carimba a suspensão neles é a materialização, acordada pela
   * troca de `status`.
   */
  async setSuspended(tenantId: string, suspended: boolean, actorId: string): Promise<boolean> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    const changed = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(tenantRef);
      if (!snap.exists) throw notFound('@core.workspace/tenant.not-found');
      if (!suspended && organizationDeletingOf(snap.data())) throw failedPrecondition('@core.tenant/organization.delete.in-progress');
      if ((organizationStatusOf(snap.data()) === 'suspended') === suspended) return false;
      tx.update(tenantRef, suspended
        ? { status: 'suspended', suspendedAt: FieldValue.serverTimestamp(), suspendedBy: actorId, updatedAt: FieldValue.serverTimestamp() }
        : { status: 'active', suspendedAt: FieldValue.delete(), suspendedBy: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
      return true;
    });
    if (!changed) return false;

    const guests = await tenantRef.collection('portalUsers').get();
    for (let start = 0; start < guests.docs.length; start += BATCH_LIMIT) {
      const batch = this.db.batch();
      guests.docs.slice(start, start + BATCH_LIMIT).forEach((guest) => {
        batch.update(guest.ref, { organizationSuspended: suspended ? true : FieldValue.delete() });
      });
      await batch.commit();
    }
    return true;
  }

  async listOwnedBy(userId: string): Promise<Array<{ tenantId: string; name: string; deleting: boolean; suspended: boolean }>> {
    const snap = await this.db.collection('tenants').where('ownerId', '==', userId).get();
    return snap.docs.map((doc) => ({
      tenantId: doc.id,
      name: typeof doc.get('name') === 'string' ? doc.get('name') as string : doc.id,
      deleting: organizationDeletingOf(doc.data()),
      suspended: organizationStatusOf(doc.data()) === 'suspended',
    }));
  }

  async markDeleting(tenantId: string, actorId: string): Promise<boolean> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(tenantRef);
      if (!snap.exists) throw notFound('@core.workspace/tenant.not-found');
      if (organizationDeletingOf(snap.data())) return false;
      if (organizationStatusOf(snap.data()) !== 'suspended') throw failedPrecondition('@core.tenant/organization.delete.not-suspended');
      tx.update(tenantRef, {
        [ORGANIZATION_DELETING_FIELD]: true,
        deletingAt: FieldValue.serverTimestamp(),
        deletingBy: actorId,
      });
      return true;
    });
  }

  async listDeleting(): Promise<Array<{ tenantId: string; deletingAt: number | null }>> {
    const snap = await this.db.collection('tenants').where(ORGANIZATION_DELETING_FIELD, '==', true).get();
    return snap.docs.map((doc) => {
      const at = doc.get('deletingAt') as { toMillis?: () => number } | undefined;
      return { tenantId: doc.id, deletingAt: typeof at?.toMillis === 'function' ? at.toMillis() : null };
    });
  }

  async removeMember(tenantId: string, userId: string, removedBy: string): Promise<void> {
    const tenantRef = this.db.collection('tenants').doc(tenantId);
    const memberRef = tenantRef.collection('members').doc(userId);

    // Stamp separado da transação: um único commit não pode ter update() e delete() no mesmo doc
    // (o segundo sobrescreveria o primeiro) — a trigger de auditoria lê este campo no snapshot "before".
    await memberRef.update({ deletedBy: removedBy }).catch(() => undefined);

    await this.db.runTransaction(async (tx) => {
      const tenantSnap = await tx.get(tenantRef);
      const memberSnap = await tx.get(memberRef);
      if (!memberSnap.exists) return;

      const count = (tenantSnap.data()?.memberCount as number | undefined) ?? 0;
      tx.delete(memberRef);
      if (tenantSnap.exists) {
        tx.update(tenantRef, { memberCount: Math.max(0, count - 1), updatedAt: FieldValue.serverTimestamp() });
      }
    });

    try {
      await this.db.collection('users').doc(userId).update({ tenantIds: FieldValue.arrayRemove(tenantId) });
    } catch {
      // Non-critical: mesma limitação de escrita cross-user do client atual.
    }
  }
}
