import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { OTHER_TENANT, TENANT, asUser, seed, testEnv } from './helpers';

/**
 * Os grupos dos rollups (#62) são do SERVIDOR, nas duas direções. O grupo é calculado sobre TODOS os
 * registros da coleção: lido direto, daria a quem só vê os próprios lançamentos o total dos lançamentos de
 * todo mundo. Quem entrega é a callable, depois de conferir a leitura e a supervisão. E gravado do cliente,
 * seria um total que nenhum registro explica.
 *
 * O job do preenchimento segue o de `aggregate_backfills`: todo membro lê (é de lá que vem o aviso da
 * passada em curso), ninguém grava.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { membro: {}, gestor: {}, deFora: {} },
    owners: { [TENANT]: 'dono', [OTHER_TENANT]: 'outroDono' },
    members: {
      [TENANT]: { membro: ['lancamentos.read'], gestor: ['screens.manage', 'lancamentos.read', 'lancamentos.read-all'] },
      [OTHER_TENANT]: { deFora: ['screens.manage'] },
    },
    records: {
      [TENANT]: {
        'record_rollups/g1': { collection: 'lancamentos', rollup: 'by-account', signature: 's', keys: { account: '1.1' }, values: { debit: 10 }, count: 1 },
        'rollup_contributions/c1': { collection: 'lancamentos', rollup: 'by-account', signature: 's', recordId: 'r1', group: 'g1', values: { debit: 10 } },
        'rollup_backfills/lancamentos': { status: 'running', pending: { 'by-account': 'x' }, reconciled: {} },
      },
    },
  });
});

const group = (uid: string) => doc(asUser(env, uid), `tenants/${TENANT}/record_rollups/g1`);
const job = (uid: string, tenantId: string = TENANT) =>
  doc(asUser(env, uid), `tenants/${tenantId}/rollup_backfills/lancamentos`);

describe('os grupos dos rollups', () => {
  it('ninguém lê do cliente — nem o dono, nem quem vê todos os registros', async () => {
    await assertFails(getDoc(group('membro')));
    await assertFails(getDoc(group('gestor')));
    await assertFails(getDoc(group('dono')));
    await assertFails(getDocs(collection(asUser(env, 'gestor'), `tenants/${TENANT}/record_rollups`)));
  });

  it('ninguém grava do cliente', async () => {
    await assertFails(updateDoc(group('dono'), { values: { debit: 999 } }));
    await assertFails(setDoc(doc(asUser(env, 'dono'), `tenants/${TENANT}/record_rollups/g2`), { count: 1 }));
    await assertFails(deleteDoc(group('dono')));
  });
});

describe('o razão dos rollups', () => {
  const contribution = (uid: string) => doc(asUser(env, uid), `tenants/${TENANT}/rollup_contributions/c1`);

  it('ninguém lê nem grava do cliente — uma contribuição forjada faria o grupo descontar o que nunca somou', async () => {
    await assertFails(getDoc(contribution('gestor')));
    await assertFails(getDoc(contribution('dono')));
    await assertFails(updateDoc(contribution('dono'), { values: { debit: 999 } }));
    await assertFails(deleteDoc(contribution('dono')));
  });
});

describe('o job do preenchimento dos rollups', () => {
  it('todo membro lê; quem não é do escritório, não', async () => {
    await assertSucceeds(getDoc(job('membro')));
    await assertFails(getDoc(job('deFora')));
  });

  it('ninguém grava do cliente — nem quem administra as telas', async () => {
    await assertFails(updateDoc(job('gestor'), { reconciled: { 'by-account': 'x' }, status: 'done' }));
    await assertFails(deleteDoc(job('gestor')));
  });
});
