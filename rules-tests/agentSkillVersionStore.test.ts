import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import type { Timestamp } from 'firebase-admin/firestore';
import { getDb, initFirebase } from '../functions/src/infrastructure/firebase/initFirebase';
import { FirestoreAgentSkillVersionStore, skillRevisionOf } from '../functions/src/data/repositories/FirestoreAgentSkillVersionStore';
import type { SkillVersionStore } from '../functions/src/domain/services/agentSkillVersions';
import { AGENT_SKILL_VERSIONS_MAX } from '../src/domain/schema/agent/agentSkillStore';
import { TENANT, testEnv } from './helpers';

/** O histórico das skills contra o Firestore de verdade (#176): ordem, teto e troca de nome. */
let env: RulesTestEnvironment;
let db: ReturnType<typeof getDb>;
const at = (second: number) => new Date((1_800_000_000 + second) * 1000);
const revision = (second: number) => skillRevisionOf({ seconds: 1_800_000_000 + second, nanoseconds: 0 } as Timestamp);
const content = (text: string) => ({ files: { 'SKILL.md': text, 'references/a.md': 'x' }, requiredPermissions: ['x.read'] });
const store = (kind: 'organization' | 'personal'): SkillVersionStore =>
  new FirestoreAgentSkillVersionStore(db).of(TENANT, kind, async (uid) => `nome de ${uid}`);
const texts = async (path: string) =>
  (await db.collection(`tenants/${TENANT}/${path}/versions`).orderBy('savedAt').get()).docs.map((one) => one.get('files')['SKILL.md']);
const save = (target: SkillVersionStore, id: string, second: number, text: string, whileStored = false) =>
  target.save(id, revision(second), content(text), 'ana', { whileStored });

beforeAll(async () => {
  env = await testEnv();
  process.env.GCLOUD_PROJECT = 'demo-microteia';
  initFirebase();
  db = getDb();
});
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

describe('FirestoreAgentSkillVersionStore', () => {
  it('guarda quem salvou, não reescreve a versão e lê a mais nova até uma revisão', async () => {
    const skills = store('organization');
    await save(skills, 's', 2, 'b');
    await save(skills, 's', 1, 'a');
    await save(skills, 's', 2, 'outro');
    expect(await texts('agentSkills/s')).toEqual(['a', 'b']);
    expect((await skills.contentUpTo('s', revision(1)))).toEqual(content('a'));
    expect((await skills.contentUpTo('s', revision(9)))).toEqual(content('b'));
    expect(await skills.contentUpTo('s', revision(0))).toBeNull();
    const [first] = (await db.collection(`tenants/${TENANT}/agentSkills/s/versions`).get()).docs;
    expect(first.data()).toMatchObject({ savedBy: 'ana', savedByName: 'nome de ana' });
    expect(first.get('savedAt').toDate()).toEqual(at(1));
  });

  it('acima do teto, saem as mais antigas', async () => {
    const skills = store('organization');
    for (let second = 0; second < AGENT_SKILL_VERSIONS_MAX + 2; second += 1) await save(skills, 's', second, String(second));
    const kept = await texts('agentSkills/s');
    expect(kept).toHaveLength(AGENT_SKILL_VERSIONS_MAX);
    expect(kept[0]).toBe('2');
  });

  it('a pessoal já excluída não volta a ter histórico', async () => {
    const skills = store('personal');
    await save(skills, 'ana_s', 1, 'a', true);
    expect(await texts('personalAgentSkills/ana_s')).toEqual([]);
    await db.doc(`tenants/${TENANT}/personalAgentSkills/ana_s`).set({ name: 's' });
    await save(skills, 'ana_s', 1, 'a', true);
    expect(await texts('personalAgentSkills/ana_s')).toEqual(['a']);
    await skills.removeAll('ana_s');
    expect(await texts('personalAgentSkills/ana_s')).toEqual([]);
  });

  it('a troca de nome acha a herdeira do MESMO dono, só na hora da troca, e leva as versões', async () => {
    const skills = store('personal');
    const heir = (owner: string) => db.doc(`tenants/${TENANT}/personalAgentSkills/${owner}_novo`)
      .set({ name: 'novo', ownerId: owner, renamedFrom: 's', renamedAt: at(5) });
    await heir('bia');
    expect(await skills.renamedTo({ name: 's', ownerId: 'ana' }, at(5))).toBeNull();
    await heir('ana');
    expect(await skills.renamedTo({ name: 's', ownerId: 'ana' }, at(5))).toBe('ana_novo');
    expect(await skills.renamedTo({ name: 's', ownerId: 'ana' }, at(60))).toBeNull();

    await save(skills, 'ana_s', 1, 'a');
    await save(skills, 'ana_novo', 6, 'c');
    await save(skills, 'ana_s', 2, 'b');
    await skills.move('ana_s', 'ana_novo');
    expect(await texts('personalAgentSkills/ana_novo')).toEqual(['a', 'b', 'c']);
    expect(await texts('personalAgentSkills/ana_s')).toEqual([]);
  });
});
