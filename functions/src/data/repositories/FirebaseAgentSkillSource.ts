import type { Firestore, QuerySnapshot } from 'firebase-admin/firestore';
import type { IAgentSkillSource, OrganizationSkills } from '../../domain/repositories/IAgentSkillSource';
import type { SkillModuleTemplate } from '../../domain/schema/plugin/skill';
import {
  AGENT_SKILLS_COLLECTION,
  AGENT_SKILL_SETTINGS_DOC,
  PERSONAL_AGENT_SKILLS_COLLECTION,
  readDisabledExtensionSkills,
  readStoredSkill,
  storedSkillIssues,
} from '../../domain/schema/agent/agentSkillStore';

/**
 * O cliente do MCP pede a lista e depois arquivo por arquivo, cada um numa requisição: sem isto cada pedido
 * releria todas. Um minuto é o que uma skill desligada ainda pode levar para sair do ar.
 */
const CACHE_MS = 60_000;

interface Entry {
  value: Promise<unknown>;
  expiresAt: number;
}

/** A malformada fica de fora: uma só faria o cliente do MCP descartar a lista inteira. */
const served = (snapshot: QuerySnapshot): SkillModuleTemplate[] => {
  const skills: SkillModuleTemplate[] = [];
  for (const document of snapshot.docs) {
    const { active, ...skill } = readStoredSkill(document.data());
    if (active && storedSkillIssues(skill).length === 0) skills.push(skill);
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
};

export class FirebaseAgentSkillSource implements IAgentSkillSource {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly db: Firestore,
    private readonly now: () => number = Date.now,
  ) {}

  organization(tenantId: string): Promise<OrganizationSkills> {
    return this.cached(`${tenantId}/`, async () => {
      const tenant = this.db.collection('tenants').doc(tenantId);
      const [skills, settings] = await Promise.all([
        tenant.collection(AGENT_SKILLS_COLLECTION).where('active', '==', true).get(),
        tenant.collection('settings').doc(AGENT_SKILL_SETTINGS_DOC).get(),
      ]);
      return {
        skills: served(skills),
        disabledExtensionSkills: new Set(readDisabledExtensionSkills(settings.data())),
      };
    });
  }

  personal(tenantId: string, userId: string): Promise<readonly SkillModuleTemplate[]> {
    return this.cached(`${tenantId}/${userId}`, async () => served(
      await this.db.collection('tenants').doc(tenantId).collection(PERSONAL_AGENT_SKILLS_COLLECTION)
        .where('ownerId', '==', userId).get(),
    ));
  }

  private cached<T>(key: string, read: () => Promise<T>): Promise<T> {
    const now = this.now();
    for (const [one, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(one);
    const hit = this.entries.get(key);
    if (hit) return hit.value as Promise<T>;
    const value = read();
    this.entries.set(key, { value, expiresAt: now + CACHE_MS });
    // Uma leitura que falhou não pode responder por um minuto.
    value.catch(() => { if (this.entries.get(key)?.value === value) this.entries.delete(key); });
    return value;
  }
}
