import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { StoredSkillKind, SkillVersionStore } from '../../domain/services/agentSkillVersions';
import {
  AGENT_SKILLS_COLLECTION,
  AGENT_SKILL_VERSIONS_MAX,
  AGENT_SKILL_VERSIONS_SUBCOLLECTION,
  PERSONAL_AGENT_SKILLS_COLLECTION,
  skillContentOf,
} from '../../domain/schema/agent/agentSkillStore';

const SECONDS_DIGITS = 12;
const NANOS_DIGITS = 9;

/**
 * A troca de nome e a exclusão do nome antigo são a mesma gravação. A folga cobre a diferença entre os dois
 * relógios do banco (`serverTimestamp` e o do commit), e separa esta exclusão da de outra skill que nasça
 * depois com o nome que ficou livre.
 */
const RENAME_WINDOW_MS = 10_000;

/** A hora da gravação como id: com largura fixa, a ordem do texto é a do tempo. */
export const skillRevisionOf = (time: Timestamp): string =>
  `${String(time.seconds).padStart(SECONDS_DIGITS, '0')}${String(time.nanoseconds).padStart(NANOS_DIGITS, '0')}`;

const timeOf = (revision: string): Timestamp =>
  new Timestamp(Number(revision.slice(0, SECONDS_DIGITS)), Number(revision.slice(SECONDS_DIGITS)));

export class FirestoreAgentSkillVersionStore {
  constructor(private readonly db: Firestore) {}

  /** `authorName` resolve o nome uma vez, ao guardar: quem saiu do escritório continua identificado. */
  of(tenantId: string, kind: StoredSkillKind, authorName: (userId: string) => Promise<string>): SkillVersionStore {
    const skills = this.db.collection('tenants').doc(tenantId)
      .collection(kind === 'personal' ? PERSONAL_AGENT_SKILLS_COLLECTION : AGENT_SKILLS_COLLECTION);
    const versionsOf = (skillId: string) => skills.doc(skillId).collection(AGENT_SKILL_VERSIONS_SUBCOLLECTION);

    const trim = async (skillId: string): Promise<void> => {
      const extra = await versionsOf(skillId).orderBy('savedAt', 'desc').offset(AGENT_SKILL_VERSIONS_MAX).select().get();
      await Promise.all(extra.docs.map((one) => one.ref.delete()));
    };

    return {
      contentUpTo: async (skillId, revision) => {
        const found = await versionsOf(skillId).where('savedAt', '<=', timeOf(revision)).orderBy('savedAt', 'desc').limit(1).get();
        return found.empty ? null : skillContentOf(found.docs[0].data());
      },

      save: async (skillId, revision, content, savedBy, { whileStored }) => {
        const target = versionsOf(skillId).doc(revision);
        const savedByName = savedBy ? await authorName(savedBy) : '';
        await this.db.runTransaction(async (transaction) => {
          const [existing, skill] = await Promise.all([
            transaction.get(target),
            whileStored ? transaction.get(skills.doc(skillId)) : null,
          ]);
          if (existing.exists || (skill && !skill.exists)) return;
          transaction.create(target, { ...content, savedAt: timeOf(revision), savedBy, savedByName });
        });
        await trim(skillId);
      },

      renamedTo: async (before, deletedAt) => {
        if (typeof before.name !== 'string') return null;
        const named = skills.where('renamedFrom', '==', before.name);
        // Sem o dono, a skill de outra pessoa que teve o mesmo nome receberia este histórico.
        const found = await (kind === 'personal' ? named.where('ownerId', '==', before.ownerId ?? '') : named)
          .select('renamedAt').get();
        const heir = found.docs.find((one) => {
          const renamedAt = one.get('renamedAt');
          return renamedAt instanceof Timestamp && Math.abs(renamedAt.toMillis() - deletedAt.getTime()) <= RENAME_WINDOW_MS;
        });
        return heir?.id ?? null;
      },

      move: async (fromSkillId, toSkillId) => {
        const refs = (await versionsOf(fromSkillId).orderBy(FieldPath.documentId()).select().get()).docs.map((one) => one.ref);
        // Uma por gravação: cinquenta versões de 800 KB não cabem num lote.
        for (const ref of refs) {
          const data = (await ref.get()).data();
          if (!data) continue;
          await this.db.batch().set(versionsOf(toSkillId).doc(ref.id), data).delete(ref).commit();
        }
        await trim(toSkillId);
      },

      removeAll: async (skillId) => {
        const refs = (await versionsOf(skillId).select().get()).docs.map((one) => one.ref);
        await Promise.all(refs.map((ref) => ref.delete()));
      },
    };
  }
}
