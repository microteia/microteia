import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, runTransaction, setDoc, updateDoc, where } from 'firebase/firestore';
import { OTHER_TENANT, TENANT, asUser, seed, testEnv } from './helpers';

/**
 * As skills dos agentes (#174): a da organização é de quem as gerencia; a pessoal, só do dono — nem o dono
 * do escritório a lê.
 */
let env: RulesTestEnvironment;
const skill = (name: string, extra: Record<string, unknown> = {}) =>
  ({ name, active: false, files: { 'SKILL.md': 'x' }, requiredPermissions: [], ...extra });

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { ana: {}, bia: {}, gestora: {}, semPermissao: {}, configura: {}, deFora: {} },
    owners: { [TENANT]: 'dono', [OTHER_TENANT]: 'outroDono' },
    members: {
      [TENANT]: {
        ana: ['agent-skills.personal'],
        bia: ['agent-skills.personal'],
        gestora: ['agent-skills.manage'],
        semPermissao: ['x.read'],
        configura: ['settings.manage'],
      },
      [OTHER_TENANT]: { deFora: ['agent-skills.manage', 'agent-skills.personal'] },
    },
    records: {
      [TENANT]: {
        'agentSkills/triagem': skill('triagem'),
        'personalAgentSkills/ana_minha': skill('minha', { ownerId: 'ana' }),
        'agentSkills/triagem/versions/v1': { files: { 'SKILL.md': 'antes' } },
        'agentSkills/excluida/versions/v1': { files: { 'SKILL.md': 'antes' } },
        'personalAgentSkills/ana_minha/versions/v1': { files: { 'SKILL.md': 'antes' } },
        'personalAgentSkills/anabela_minha/versions/v1': { files: { 'SKILL.md': 'antes' } },
        'personalAgentSkills/semPermissao_velha': skill('velha', { ownerId: 'semPermissao' }),
      },
    },
  });
});

const at = (uid: string, path: string) => doc(asUser(env, uid), `tenants/${TENANT}/${path}`);
const all = (uid: string, name: string) => collection(asUser(env, uid), `tenants/${TENANT}/${name}`);

describe('organização', () => {
  it('quem gerencia lista, cria, liga e apaga; o dono do escritório também', async () => {
    await assertSucceeds(getDocs(all('gestora', 'agentSkills')));
    await assertSucceeds(setDoc(at('gestora', 'agentSkills/nova'), skill('nova')));
    await assertSucceeds(updateDoc(at('dono', 'agentSkills/triagem'), { active: true }));
    await assertSucceeds(deleteDoc(at('gestora', 'agentSkills/triagem')));
  });

  it('ninguém mais lê, publica ou altera', async () => {
    for (const uid of ['ana', 'semPermissao', 'configura', 'deFora']) {
      await assertFails(getDoc(at(uid, 'agentSkills/triagem')));
      await assertFails(setDoc(at(uid, 'agentSkills/nova'), skill('nova')));
      await assertFails(updateDoc(at(uid, 'agentSkills/triagem'), { active: true }));
      await assertFails(deleteDoc(at(uid, 'agentSkills/triagem')));
    }
  });

  it('o id é o nome, e sem SKILL.md não se grava', async () => {
    await assertFails(setDoc(at('gestora', 'agentSkills/outro'), skill('nova')));
    await assertFails(setDoc(at('gestora', 'agentSkills/nova'), skill('nova', { files: { 'a.md': 'x' } })));
  });
});

describe('pessoal', () => {
  it('o dono lê a sua, inclusive a que ainda não existe — é o que a gravação confere antes', async () => {
    await assertSucceeds(getDoc(at('ana', 'personalAgentSkills/ana_minha')));
    await assertSucceeds(getDocs(query(all('ana', 'personalAgentSkills'), where('ownerId', '==', 'ana'))));
    const target = at('ana', 'personalAgentSkills/ana_nova');
    await assertSucceeds(runTransaction(target.firestore as never, async (transaction) => {
      await transaction.get(target);
      transaction.set(target, skill('nova', { ownerId: 'ana' }));
    }));
  });

  it('ninguém mais a vê: nem outro membro, nem quem gerencia as da organização, nem o dono do escritório', async () => {
    for (const uid of ['bia', 'gestora', 'dono', 'deFora']) {
      await assertFails(getDoc(at(uid, 'personalAgentSkills/ana_minha')));
      await assertFails(getDocs(all(uid, 'personalAgentSkills')));
      await assertFails(getDocs(query(all(uid, 'personalAgentSkills'), where('ownerId', '==', 'ana'))));
      await assertFails(updateDoc(at(uid, 'personalAgentSkills/ana_minha'), { active: true }));
      await assertFails(deleteDoc(at(uid, 'personalAgentSkills/ana_minha')));
    }
  });

  it('não se grava em nome de outro, nem com id de outro, nem sem a permissão', async () => {
    await assertFails(setDoc(at('bia', 'personalAgentSkills/ana_falsa'), skill('falsa', { ownerId: 'ana' })));
    await assertFails(setDoc(at('bia', 'personalAgentSkills/ana_falsa'), skill('falsa', { ownerId: 'bia' })));
    await assertFails(updateDoc(at('ana', 'personalAgentSkills/ana_minha'), { ownerId: 'bia' }));
    await assertFails(setDoc(at('semPermissao', 'personalAgentSkills/semPermissao_nova'), skill('nova', { ownerId: 'semPermissao' })));
  });

  it('quem perdeu a permissão ainda apaga a sua, mas não a liga', async () => {
    await assertFails(updateDoc(at('semPermissao', 'personalAgentSkills/semPermissao_velha'), { active: true }));
    await assertSucceeds(deleteDoc(at('semPermissao', 'personalAgentSkills/semPermissao_velha')));
  });
});

describe('as skills de extensão desligadas', () => {
  it('só quem gerencia skills as altera, e todo membro lê', async () => {
    await assertSucceeds(setDoc(at('gestora', 'settings/agentSkills'), { disabled: ['com.acme/x'] }));
    await assertSucceeds(getDoc(at('ana', 'settings/agentSkills')));
    await assertFails(setDoc(at('ana', 'settings/agentSkills'), { disabled: [] }));
    await assertFails(setDoc(at('configura', 'settings/agentSkills'), { disabled: [] }));
    await assertFails(deleteDoc(at('configura', 'settings/agentSkills')));
  });
});

describe('versões (#176)', () => {
  it('as da organização são de quem gerencia, inclusive as de uma skill excluída', async () => {
    for (const uid of ['gestora', 'dono']) {
      await assertSucceeds(getDocs(all(uid, 'agentSkills/triagem/versions')));
      await assertSucceeds(getDocs(all(uid, 'agentSkills/excluida/versions')));
    }
    for (const uid of ['ana', 'semPermissao', 'configura', 'deFora']) {
      await assertFails(getDocs(all(uid, 'agentSkills/triagem/versions')));
      await assertFails(getDoc(at(uid, 'agentSkills/triagem/versions/v1')));
    }
  });

  it('as pessoais são só do dono, e um id que começa igual não basta', async () => {
    await assertSucceeds(getDocs(all('ana', 'personalAgentSkills/ana_minha/versions')));
    await assertFails(getDocs(all('ana', 'personalAgentSkills/anabela_minha/versions')));
    for (const uid of ['bia', 'gestora', 'dono', 'deFora']) {
      await assertFails(getDocs(all(uid, 'personalAgentSkills/ana_minha/versions')));
      await assertFails(getDoc(at(uid, 'personalAgentSkills/ana_minha/versions/v1')));
    }
  });

  it('ninguém grava, altera ou apaga uma versão', async () => {
    for (const [uid, skillPath] of [['gestora', 'agentSkills/triagem'], ['dono', 'agentSkills/triagem'], ['ana', 'personalAgentSkills/ana_minha']]) {
      await assertFails(setDoc(at(uid, `${skillPath}/versions/v2`), { files: {} }));
      await assertFails(updateDoc(at(uid, `${skillPath}/versions/v1`), { files: {} }));
      await assertFails(deleteDoc(at(uid, `${skillPath}/versions/v1`)));
    }
  });
});
