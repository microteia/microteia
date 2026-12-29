import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { getMetadata, ref, uploadString, type FirebaseStorage } from 'firebase/storage';
import { OTHER_TENANT, TENANT, asUser, seed, testEnv } from './helpers';

/**
 * As conversas com quem é de fora (#178): quem tem a permissão de leitura lê, e ninguém grava — a janela de
 * 24 horas, o responsável e a Auditoria são conferidos na callable, e uma escrita do cliente passaria por fora.
 */
let env: RulesTestEnvironment;
const FILE = `tenants/${TENANT}/conversationMedia/th1/m1`;
const storageOf = (uid: string) => env.authenticatedContext(uid).storage() as unknown as FirebaseStorage;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { leitor: {}, gestor: {}, comum: {}, vizinho: {} },
    owners: { [TENANT]: 'dono', [OTHER_TENANT]: 'outro' },
    members: {
      [TENANT]: {
        leitor: ['conversation-inbox.read'],
        gestor: ['conversation-inbox.read', 'conversation-inbox.reply', 'conversation-inbox.manage'],
        comum: ['conversationThreads.read', 'conversationThreads.update', 'conversationMedia.read', 'conversationChannels.read'],
      },
      [OTHER_TENANT]: { vizinho: ['conversation-inbox.read'] },
    },
    records: {
      [TENANT]: {
        'conversationThreads/th1': { status: 'queued', assigneeId: null, lastMessageAt: 1 },
        'conversationThreads/th1/messages/m1': { text: 'oi', sentAt: 1 },
        'conversationChannels/c1': { name: 'Canal', verifyToken: 'v' },
        'conversationChannels/c1/secrets/current': { accessToken: 'segredo' },
        'conversationContacts/p1': { name: 'Ana' },
        'conversationMessageRefs/r1': { threadId: 'th1' },
        'conversationEvents/e1': { channelId: 'c1' },
      },
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await uploadString(ref(context.storage() as unknown as FirebaseStorage, FILE), 'x');
  });
});

describe('conversas', () => {
  it('quem lê a caixa lista as conversas e as mensagens', async () => {
    for (const uid of ['leitor', 'dono']) {
      const threads = collection(asUser(env, uid), `tenants/${TENANT}/conversationThreads`);
      await assertSucceeds(getDocs(query(threads, where('status', 'in', ['queued', 'human']), orderBy('lastMessageAt', 'desc'), limit(50))));
      await assertSucceeds(getDocs(query(collection(threads, 'th1/messages'), orderBy('sentAt', 'desc'), limit(50))));
    }
  });

  it('sem a permissão, ou de outro escritório, nem a conversa, nem a mensagem, nem o arquivo', async () => {
    for (const uid of ['comum', 'vizinho']) {
      const db = asUser(env, uid);
      await assertFails(getDoc(doc(db, `tenants/${TENANT}/conversationThreads/th1`)));
      await assertFails(getDoc(doc(db, `tenants/${TENANT}/conversationThreads/th1/messages/m1`)));
      await assertFails(getMetadata(ref(storageOf(uid), FILE)));
    }
  });

  it('ninguém grava pelo cliente, nem quem gerencia', async () => {
    const db = asUser(env, 'gestor');
    await assertFails(updateDoc(doc(db, `tenants/${TENANT}/conversationThreads/th1`), { assigneeId: 'gestor' }));
    await assertFails(deleteDoc(doc(db, `tenants/${TENANT}/conversationThreads/th1`)));
    await assertFails(setDoc(doc(db, `tenants/${TENANT}/conversationThreads/th1/messages/m2`), { text: 'forjada' }));
  });

  it('canal, credencial, contato, marca e fila são só do servidor', async () => {
    for (const uid of ['leitor', 'gestor', 'dono', 'comum']) {
      const db = asUser(env, uid);
      for (const path of ['conversationChannels/c1', 'conversationChannels/c1/secrets/current', 'conversationContacts/p1', 'conversationMessageRefs/r1', 'conversationEvents/e1']) {
        await assertFails(getDoc(doc(db, `tenants/${TENANT}/${path}`)));
        await assertFails(setDoc(doc(db, `tenants/${TENANT}/${path}`), { forjado: true }));
      }
    }
  });

  it('o arquivo é lido por quem lê a caixa, e ninguém envia nem troca', async () => {
    await assertSucceeds(getMetadata(ref(storageOf('leitor'), FILE)));
    await assertFails(uploadString(ref(storageOf('gestor'), FILE), 'y'));
    await assertFails(uploadString(ref(storageOf('gestor'), `tenants/${TENANT}/conversationMedia/th1/novo`), 'y'));
  });
});
