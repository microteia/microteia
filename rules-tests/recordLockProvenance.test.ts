import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { deleteObject, ref, uploadString, type FirebaseStorage } from 'firebase/storage';
import { TENANT, asUser, seed, testEnv } from './helpers';

/**
 * A trava por estado (#124), fase 2, como SEGURANÇA:
 * - declarar, mudar ou retirar a trava de uma tela cobra `screens.record-lock` (ou `extensions.manage`);
 * - com `enteredBy`, nenhum cliente cria o registro já travado nem o leva até lá;
 * - o registro travado não perde documento nem arquivo; anexar continua livre;
 * - quem só gerencia automações não forja a procedência que a saída declarada confere.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

const HOUR_AGO = (): Timestamp => Timestamp.fromMillis(Date.now() - 60 * 60_000);
const fileOf = (record: string): string => `tenants/${TENANT}/${record}/1700000000_nota.pdf`;
const documentOf = (record: string): Record<string, unknown> => ({
  name: 'nota.pdf',
  url: 'https://example.test/nota.pdf',
  storagePath: fileOf(record),
  createdBy: 'membro',
  createdByName: 'Membro',
  createdAt: HOUR_AGO(),
  sha256: 'a'.repeat(64),
});

const NOTAS = ['notas.read', 'notas.create', 'notas.update', 'notas.delete'];
const LOCK = { field: 'status', in: ['posted'], enteredBy: ['com.acme/wf-post'] };
const RECORDS: Record<string, Record<string, unknown>> = {
  'notas/rascunho': { status: 'draft', valor: 10 },
  'notas/lancada': { status: 'posted', valor: 10 },
};

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await seed(env, {
    users: { membro: {}, designer: {}, travador: {}, instalador: {}, automatizador: {} },
    owners: { [TENANT]: 'dono' },
    members: {
      [TENANT]: {
        membro: NOTAS,
        designer: ['screens.manage'],
        travador: ['screens.manage', 'screens.record-lock'],
        instalador: ['extensions.manage', 'automation.manage'],
        automatizador: ['automation.manage'],
      },
    },
    screens: {
      [TENANT]: {
        notas: { titleSingular: 'Nota', fields: [], hasDocuments: true, lock: LOCK },
        cadastros: { titleSingular: 'Cadastro', fields: [] },
      },
    },
    records: {
      [TENANT]: {
        ...RECORDS,
        'workflow_definitions/pacote': {
          name: 'Lançar', steps: [], ownerPluginId: 'com.acme', sourceId: 'wf-post',
          contentOrigin: { kind: 'extension', pluginId: 'com.acme', sourceRev: 1 },
        },
        'workflow_definitions/escritorio': { name: 'Minha', steps: [], contentOrigin: { kind: 'edit' } },
        'scripts/pacote': {
          name: 'Conferir', sourceTs: '', compiledJs: '', ownerPluginId: 'com.acme', sourceId: 'sc-check',
          contentOrigin: { kind: 'extension', pluginId: 'com.acme', sourceRev: 1 },
        },
      },
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore() as unknown as Firestore;
    const storage = context.storage() as unknown as FirebaseStorage;
    for (const record of Object.keys(RECORDS)) {
      await setDoc(doc(db, `tenants/${TENANT}/${record}/documents/d1`), documentOf(record));
      await uploadString(ref(storage, fileOf(record)), 'pdf');
    }
  });
});

const at = (uid: string, path: string) => doc(asUser(env, uid), `tenants/${TENANT}/${path}`);
const storageOf = (uid: string) => env.authenticatedContext(uid).storage() as unknown as FirebaseStorage;

describe('a trava da tela cobra `screens.record-lock`', () => {
  it('quem só desenha telas não declara, não muda, não retira — nem exclui a tela travada', async () => {
    await assertFails(setDoc(at('designer', 'screenDefinitions/novas'), { titleSingular: 'N', fields: [], lock: LOCK }));
    await assertFails(updateDoc(at('designer', 'screenDefinitions/notas'), { lock: { ...LOCK, unlockedBy: ['wf-escritorio'] } }));
    await assertFails(updateDoc(at('designer', 'screenDefinitions/notas'), { lock: null }));
    await assertFails(deleteDoc(at('designer', 'screenDefinitions/notas')));
  });

  it('quem só desenha telas segue mexendo no resto — reenviando a trava como estava', async () => {
    await assertSucceeds(updateDoc(at('designer', 'screenDefinitions/notas'), { titleSingular: 'Nota fiscal', lock: LOCK }));
    await assertSucceeds(setDoc(at('designer', 'screenDefinitions/novas'), { titleSingular: 'N', fields: [] }));
  });

  it('`screens.record-lock` e `extensions.manage` declaram, mudam e retiram', async () => {
    await assertSucceeds(updateDoc(at('travador', 'screenDefinitions/cadastros'), { lock: LOCK }));
    await assertSucceeds(updateDoc(at('travador', 'screenDefinitions/notas'), { lock: null }));
    await assertSucceeds(updateDoc(at('instalador', 'screenDefinitions/cadastros'), { lock: { field: 'x', in: [1] } }));
  });
});

describe('`enteredBy`: só a automação põe o registro no estado travado', () => {
  it('nenhum cliente cria o registro já lançado — nem o dono', async () => {
    await assertFails(setDoc(at('membro', 'notas/nova'), { status: 'posted', valor: 10 }));
    await assertFails(setDoc(at('dono', 'notas/nova'), { status: 'posted', valor: 10 }));
    await assertSucceeds(setDoc(at('membro', 'notas/nova'), { status: 'draft', valor: 10 }));
  });

  it('nenhum cliente leva o registro até o estado travado', async () => {
    await assertFails(updateDoc(at('membro', 'notas/rascunho'), { status: 'posted' }));
    await assertSucceeds(updateDoc(at('membro', 'notas/rascunho'), { valor: 20 }));
  });
});

describe('documentos do registro travado', () => {
  it('nenhum sai — nem o carimbo de exclusão passa; anexar continua livre', async () => {
    await assertFails(deleteDoc(at('membro', 'notas/lancada/documents/d1')));
    await assertFails(updateDoc(at('membro', 'notas/lancada/documents/d1'), { deletedBy: 'membro', deletedByName: 'M', deletedByPhotoURL: '' }));
    const { sha256, ...attached } = documentOf('notas/lancada');
    void sha256;
    await assertSucceeds(setDoc(at('membro', 'notas/lancada/documents/d2'), attached));
  });

  it('fora do estado travado, o documento sai', async () => {
    await assertSucceeds(deleteDoc(at('membro', 'notas/rascunho/documents/d1')));
  });

  it('o arquivo no Storage segue o registro', async () => {
    await assertFails(deleteObject(ref(storageOf('membro'), fileOf('notas/lancada'))));
    await assertSucceeds(deleteObject(ref(storageOf('membro'), fileOf('notas/rascunho'))));
  });

  it('o registro excluído (a cascata) libera os anexos', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await deleteDoc(doc(context.firestore() as unknown as Firestore, `tenants/${TENANT}/notas/lancada`));
    });
    await assertSucceeds(deleteDoc(at('membro', 'notas/lancada/documents/d1')));
  });
});

describe('procedência de automações e Scripts', () => {
  it('quem só gerencia automações não carimba dono nem origem de extensão', async () => {
    await assertFails(setDoc(at('automatizador', 'workflow_definitions/forjada'), {
      name: 'F', steps: [], ownerPluginId: 'com.acme', sourceId: 'wf-post',
    }));
    await assertFails(setDoc(at('automatizador', 'workflow_definitions/forjada'), {
      name: 'F', steps: [], contentOrigin: { kind: 'extension', pluginId: 'com.acme', sourceRev: 1 },
    }));
    await assertFails(updateDoc(at('automatizador', 'workflow_definitions/escritorio'), { ownerPluginId: 'com.acme', sourceId: 'wf-post' }));
    await assertFails(updateDoc(at('automatizador', 'workflow_definitions/pacote'), { sourceId: 'wf-outra' }));
    await assertSucceeds(setDoc(at('automatizador', 'workflow_definitions/nova'), { name: 'N', steps: [], contentOrigin: { kind: 'edit' } }));
  });

  it('editar o conteúdo da automação de pacote exige a origem de edição — que tira a passagem', async () => {
    await assertFails(updateDoc(at('automatizador', 'workflow_definitions/pacote'), { steps: [{ id: 'x' }] }));
    await assertSucceeds(updateDoc(at('automatizador', 'workflow_definitions/pacote'), { steps: [{ id: 'x' }], contentOrigin: { kind: 'edit' } }));
  });

  it('ligar e desligar não é conteúdo: a origem fica', async () => {
    await assertSucceeds(updateDoc(at('automatizador', 'workflow_definitions/pacote'), { enabled: false }));
  });

  it('o Script de pacote segue a mesma regra', async () => {
    await assertFails(updateDoc(at('automatizador', 'scripts/pacote'), { compiledJs: 'x' }));
    await assertSucceeds(updateDoc(at('automatizador', 'scripts/pacote'), { compiledJs: 'x', contentOrigin: { kind: 'edit' } }));
  });

  it('quem instala extensões grava a procedência', async () => {
    await assertSucceeds(updateDoc(at('instalador', 'workflow_definitions/pacote'), {
      steps: [], contentOrigin: { kind: 'extension', pluginId: 'com.acme', sourceRev: 2 },
    }));
  });
});
