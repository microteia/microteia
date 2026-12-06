import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, updateDoc } from 'firebase/firestore';
import { getMetadata, ref, uploadString, type FirebaseStorage } from 'firebase/storage';
import { TENANT, asUser, seed, testEnv } from './helpers';

/**
 * A conta DESATIVADA (#121). O `SYSTEM` desativado deixa de sê-lo pelo mesmo documento que as regras já
 * leem (`users/{uid}`); o membro desativado é suspenso pelo documento de membro, como no escritório
 * suspenso. E nenhum cliente — nem o `SYSTEM` — grava a desativação: ela é da callable.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

const FILE = `tenants/${TENANT}/invoices/nf1/1700000000_nota.pdf`;
const storageOf = (uid: string) => env.authenticatedContext(uid).storage() as unknown as FirebaseStorage;

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed(env, {
    users: { dono: {}, sys: { role: 'SYSTEM' } },
    owners: { [TENANT]: 'dono' },
    records: {
      [TENANT]: {
        // Como `setUserDisabled` deixa o membro: a marca da conta, a suspensão e o conjunto vazio. O `*`
        // que ficou na `ana` prova que a suspensão sozinha basta.
        'members/ana': { userId: 'ana', tenantId: TENANT, permissions: ['*'], suspended: true, accountDisabled: true },
      },
    },
    root: {
      'users/ana': { role: 'USER', disabled: true },
      'users/sysoff': { role: 'SYSTEM', disabled: true },
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await uploadString(ref(context.storage() as unknown as FirebaseStorage, FILE), 'pdf');
  });
});

describe('conta desativada — Firestore', () => {
  it('o SYSTEM desativado não lê escritório nenhum nem lista as contas', async () => {
    await assertFails(getDocs(collection(asUser(env, 'sysoff'), `tenants/${TENANT}/members`)));
    await assertFails(getDocs(collection(asUser(env, 'sysoff'), 'users')));
    await assertFails(updateDoc(doc(asUser(env, 'sysoff'), 'users/ana'), { role: 'SYSTEM' }));
  });

  it('o membro desativado não lê o escritório, mas lê a própria conta — é por ela que a sessão termina', async () => {
    await assertFails(getDocs(collection(asUser(env, 'ana'), `tenants/${TENANT}/members`)));
    await assertSucceeds(getDoc(doc(asUser(env, 'ana'), 'users/ana')));
  });

  it('nem o SYSTEM ativo grava a desativação, nem a marca no membro', async () => {
    await assertFails(updateDoc(doc(asUser(env, 'sys'), 'users/ana'), { disabled: false }));
    await assertFails(updateDoc(doc(asUser(env, 'sys'), 'users/dono'), { disabled: true }));
    await assertFails(updateDoc(doc(asUser(env, 'sys'), `tenants/${TENANT}/members/ana`), { accountDisabled: false }));
    await assertSucceeds(updateDoc(doc(asUser(env, 'sys'), 'users/dono'), { role: 'SYSTEM' }));
  });
});

describe('conta desativada — Storage', () => {
  it('nem o membro nem o SYSTEM desativados leem o arquivo; o SYSTEM ativo lê', async () => {
    await assertFails(getMetadata(ref(storageOf('ana'), FILE)));
    await assertFails(getMetadata(ref(storageOf('sysoff'), FILE)));
    await assertSucceeds(getMetadata(ref(storageOf('sys'), FILE)));
  });
});
