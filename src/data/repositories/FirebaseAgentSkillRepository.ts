import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../infrastructure/firebase/config';
import { LocalizedError } from '../../domain/errors/LocalizedError';
import type { DeletionActor } from '../../domain/entities';
import type { IAgentSkillRepository, StoredSkillOrigin } from '../../domain/repositories/IAgentSkillRepository';
import type { SkillVersion, StoredSkill } from '../../domain/schema/agent/agentSkillStore';
import {
  AGENT_SKILLS_COLLECTION,
  AGENT_SKILL_SETTINGS_DOC,
  AGENT_SKILL_VERSIONS_MAX,
  AGENT_SKILL_VERSIONS_SUBCOLLECTION,
  PERSONAL_AGENT_SKILLS_COLLECTION,
  personalSkillId,
  readDisabledExtensionSkills,
  readStoredSkill,
  skillContentOf,
} from '../../domain/schema/agent/agentSkillStore';
import { stampDeletionActor } from '../utils/stampDeletionActor';

const refOf = (tenantId: string, origin: StoredSkillOrigin) =>
  collection(db, 'tenants', tenantId, origin === 'personal' ? PERSONAL_AGENT_SKILLS_COLLECTION : AGENT_SKILLS_COLLECTION);

const docOf = (tenantId: string, origin: StoredSkillOrigin, userId: string, name: string) =>
  doc(refOf(tenantId, origin), origin === 'personal' ? personalSkillId(userId, name) : name);

const settingsOf = (tenantId: string) => doc(db, 'tenants', tenantId, 'settings', AGENT_SKILL_SETTINGS_DOC);

export class FirebaseAgentSkillRepository implements IAgentSkillRepository {
  subscribe(
    tenantId: string,
    origin: StoredSkillOrigin,
    userId: string,
    onUpdate: (skills: StoredSkill[]) => void,
    onError: (error: Error) => void,
  ): () => void {
    const source = refOf(tenantId, origin);
    return onSnapshot(
      origin === 'personal' ? query(source, where('ownerId', '==', userId)) : source,
      (snap) => onUpdate(snap.docs.map((one) => readStoredSkill(one.data())).sort((a, b) => a.name.localeCompare(b.name))),
      onError,
    );
  }

  async save(
    tenantId: string,
    origin: StoredSkillOrigin,
    userId: string,
    skill: StoredSkill,
    { previousName, replace = false }: { previousName?: string; replace?: boolean } = {},
  ): Promise<void> {
    const target = docOf(tenantId, origin, userId, skill.name);
    const renamedFrom = previousName !== undefined && previousName !== skill.name
      ? docOf(tenantId, origin, userId, previousName)
      : null;
    await runTransaction(db, async (transaction) => {
      const current = await transaction.get(target);
      if (current.exists() && previousName !== skill.name && !replace) {
        throw new LocalizedError('@core.automation/skills.name-taken', { name: skill.name });
      }
      const before = current.exists() ? current : renamedFrom ? await transaction.get(renamedFrom) : null;
      const created = before?.exists() ? before.data() : null;
      transaction.set(target, {
        name: skill.name,
        requiredPermissions: skill.requiredPermissions ?? [],
        files: skill.files,
        active: skill.active,
        ...(origin === 'personal' ? { ownerId: userId } : {}),
        createdBy: created?.createdBy ?? userId,
        createdAt: created?.createdAt ?? serverTimestamp(),
        updatedBy: userId,
        updatedAt: serverTimestamp(),
        // É por aqui que o servidor leva o histórico para o nome novo. A gravação seguinte o conserva: a
        // exclusão do nome antigo pode ser processada depois dela.
        ...(renamedFrom
          ? { renamedFrom: previousName, renamedAt: serverTimestamp() }
          : created?.renamedFrom ? { renamedFrom: created.renamedFrom, renamedAt: created.renamedAt } : {}),
      });
      if (renamedFrom) transaction.delete(renamedFrom);
    });
  }

  async setActive(tenantId: string, origin: StoredSkillOrigin, userId: string, name: string, active: boolean): Promise<void> {
    await updateDoc(docOf(tenantId, origin, userId, name), { active, updatedBy: userId, updatedAt: serverTimestamp() });
  }

  async delete(tenantId: string, origin: StoredSkillOrigin, actor: DeletionActor, name: string): Promise<void> {
    const ref = docOf(tenantId, origin, actor.uid, name);
    // A Auditoria lê do documento apagado quem o apagou. A pessoal não é auditada.
    if (origin === 'organization') await stampDeletionActor(ref, actor);
    await deleteDoc(ref);
  }

  subscribeToVersions(
    tenantId: string,
    origin: StoredSkillOrigin,
    userId: string,
    name: string,
    onUpdate: (versions: SkillVersion[]) => void,
    onError: (error: Error) => void,
  ): () => void {
    const versions = collection(docOf(tenantId, origin, userId, name), AGENT_SKILL_VERSIONS_SUBCOLLECTION);
    return onSnapshot(
      query(versions, orderBy('savedAt', 'desc'), limit(AGENT_SKILL_VERSIONS_MAX)),
      (snap) => onUpdate(snap.docs.map((one) => {
        const data = one.data();
        return {
          ...skillContentOf(data),
          id: one.id,
          savedAt: data.savedAt instanceof Timestamp ? data.savedAt.toDate() : new Date(0),
          savedByName: typeof data.savedByName === 'string' ? data.savedByName : '',
        };
      })),
      onError,
    );
  }

  subscribeToDisabled(tenantId: string, onUpdate: (keys: string[]) => void): () => void {
    return onSnapshot(
      settingsOf(tenantId),
      (snap) => onUpdate(readDisabledExtensionSkills(snap.data())),
      (error) => console.error('[AgentSkillRepository] subscribeToDisabled:', error.message),
    );
  }

  async setExtensionSkillEnabled(tenantId: string, userId: string, key: string, enabled: boolean): Promise<void> {
    await setDoc(settingsOf(tenantId), {
      disabled: enabled ? arrayRemove(key) : arrayUnion(key),
      updatedBy: userId,
      updatedAt: serverTimestamp(),
    }, { merge: true });
  }
}
