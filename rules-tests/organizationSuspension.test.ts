import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, updateDoc } from 'firebase/firestore';
import { getMetadata, ref, uploadString, type FirebaseStorage } from 'firebase/storage';
import { TENANT, asUser, seed, testEnv } from './helpers';

/**
 * O escritório SUSPENSO (#121). A suspensão chega às regras pelo documento de membro (`suspended`),
 * materializado pelo servidor — não custa leitura nem no Firestore nem no Storage. O dono é conferido
 * também no próprio escritório, que o termo dele já lê. O convidado do portal, pelo convite.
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
    users: { dono: {}, ana: {}, sys: { role: 'SYSTEM' }, convidado: {} },
    owners: { [TENANT]: 'dono' },
    records: {
      [TENANT]: {
        // O dono como a materialização o deixa: sem permissão, e com a marca. A `ana` guarda um `*` que
        // a materialização não teria deixado — é a prova de que a marca sozinha basta.
        'members/dono': { userId: 'dono', tenantId: TENANT, permissions: [], suspended: true },
        'members/ana': { userId: 'ana', tenantId: TENANT, permissions: ['*'], suspended: true },
        'portalUsers/convidado': { email: 'c@x.com', subjectKeys: ['clientes:c1'], organizationSuspended: true },
        'portalRecords/invoices__nf1': { audience: ['convidado'], subjectKeys: ['clientes:c1'], collection: 'invoices', recordId: 'nf1' },
      },
    },
    root: { [`tenants/${TENANT}`]: { name: TENANT, ownerId: 'dono', status: 'suspended' } },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await uploadString(ref(context.storage() as unknown as FirebaseStorage, FILE), 'pdf');
  });
});

describe('escritório suspenso — Firestore', () => {
  it('o membro não lê nada do escritório, nem com o curinga ainda no documento', async () => {
    await assertFails(getDocs(collection(asUser(env, 'ana'), `tenants/${TENANT}/members`)));
    await assertFails(getDocs(collection(asUser(env, 'ana'), `tenants/${TENANT}/roles`)));
  });

  it('o dono não passa pelo `ownerId`', async () => {
    await assertFails(getDocs(collection(asUser(env, 'dono'), `tenants/${TENANT}/members`)));
    await assertFails(updateDoc(doc(asUser(env, 'dono'), `tenants/${TENANT}`), { name: 'Outro' }));
  });

  it('o próprio documento de membro e o do escritório continuam legíveis — é por eles que a tela explica', async () => {
    await assertSucceeds(getDoc(doc(asUser(env, 'ana'), `tenants/${TENANT}/members/ana`)));
    await assertSucceeds(getDoc(doc(asUser(env, 'ana'), `tenants/${TENANT}`)));
  });

  it('o SYSTEM continua entrando, e ninguém no navegador muda a situação — nem ele', async () => {
    await assertSucceeds(getDocs(collection(asUser(env, 'sys'), `tenants/${TENANT}/members`)));
    await assertFails(updateDoc(doc(asUser(env, 'sys'), `tenants/${TENANT}`), { status: 'active' }));
    await assertFails(updateDoc(doc(asUser(env, 'sys'), `tenants/${TENANT}`), { deleting: true }));
    await assertFails(updateDoc(doc(asUser(env, 'sys'), `tenants/${TENANT}/members/ana`), { suspended: false }));
  });

  it('o convidado do portal não lê a projeção que o nomeia', async () => {
    await assertFails(getDoc(doc(asUser(env, 'convidado'), `tenants/${TENANT}/portalRecords/invoices__nf1`)));
  });
});

describe('escritório suspenso — Storage', () => {
  it('o membro não lê o arquivo, nem com o curinga ainda no documento; o SYSTEM lê', async () => {
    await assertFails(getMetadata(ref(storageOf('ana'), FILE)));
    await assertFails(getMetadata(ref(storageOf('dono'), FILE)));
    await assertSucceeds(getMetadata(ref(storageOf('sys'), FILE)));
  });
});
