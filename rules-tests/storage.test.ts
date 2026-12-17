import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteObject, getMetadata, listAll, ref, uploadString, type FirebaseStorage, type StorageReference } from 'firebase/storage';
import { doc, setDoc, type Firestore } from 'firebase/firestore';
import { TENANT, seed, testEnv } from './helpers';

/**
 * O Storage segue a PERMISSÃO da coleção, como o registro. O link de download (com `token=`) não
 * passa por regra nenhuma, e por isso não aparece aqui: é ele que continua abrindo para quem o tem.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

const FILE = `tenants/${TENANT}/invoices/nf1/1700000000_nota.pdf`;
const storageOf = (uid: string) => env.authenticatedContext(uid).storage() as unknown as FirebaseStorage;

/**
 * O `clearStorage()` da biblioteca só apaga o que está na RAIZ do bucket, e aqui tudo mora em pasta: o
 * enviado por um teste ficava para o seguinte, onde enviar de novo vira troca — que a regra recusa.
 */
const emptyFolder = async (folder: StorageReference): Promise<void> => {
  const { items, prefixes } = await listAll(folder);
  await Promise.all([...items.map((item) => deleteObject(item)), ...prefixes.map(emptyFolder)]);
};

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled((context) => emptyFolder(ref(context.storage() as unknown as FirebaseStorage)));
  await seed(env, {
    users: { dono: {}, leitor: {}, editor: {}, outro: {}, gerente: {}, conversa: {}, sys: { role: 'SYSTEM' } },
    owners: { [TENANT]: 'dono' },
    members: {
      [TENANT]: {
        // O dono como ele existe em produção: o servidor carimba o curinga no documento de membro dele.
        dono: ['*'],
        leitor: ['invoices.read'],
        editor: ['invoices.read', 'invoices.update'],
        outro: ['clients.read'],
        gerente: ['tenant.update'],
        conversa: ['assistant.use'],
      },
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await uploadString(ref(context.storage() as unknown as FirebaseStorage, FILE), 'pdf');
  });
});

describe('arquivos de registro', () => {
  it('lê pelo SDK quem lê a coleção — o membro de outra tela, não', async () => {
    await assertSucceeds(getMetadata(ref(storageOf('leitor'), FILE)));
    await assertSucceeds(getMetadata(ref(storageOf('dono'), FILE)));
    await assertFails(getMetadata(ref(storageOf('outro'), FILE)));
  });

  it('envia quem altera a coleção; quem só lê, não', async () => {
    const novo = `tenants/${TENANT}/invoices/nf1/1700000001_recibo.pdf`;
    await assertSucceeds(uploadString(ref(storageOf('editor'), novo), 'x'));
    await assertFails(uploadString(ref(storageOf('leitor'), `tenants/${TENANT}/invoices/nf1/1700000002_x.pdf`), 'x'));
  });

  it('apaga quem altera a coleção — o campo antigo `role` não decide mais nada', async () => {
    await assertFails(deleteObject(ref(storageOf('leitor'), FILE)));
    await assertSucceeds(deleteObject(ref(storageOf('editor'), FILE)));
  });

  it('o dono anexa e lê pelo curinga do documento de membro — sem ler o escritório', async () => {
    const novo = `tenants/${TENANT}/invoices/nf1/1700000003_procuracao.pdf`;
    await assertSucceeds(uploadString(ref(storageOf('dono'), novo), 'x'));
    await assertSucceeds(getMetadata(ref(storageOf('dono'), novo)));
    await assertSucceeds(deleteObject(ref(storageOf('dono'), novo)));
  });

  it('o SYSTEM que não é membro anexa e lê', async () => {
    const novo = `tenants/${TENANT}/invoices/nf1/1700000004_sys.pdf`;
    await assertSucceeds(uploadString(ref(storageOf('sys'), novo), 'x'));
    await assertSucceeds(getMetadata(ref(storageOf('sys'), novo)));
  });

  it('o dono ainda sem o curinga materializado não anexa — o Storage não lê `tenants/{id}.ownerId`', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore() as unknown as Firestore, `tenants/${TENANT}/members/dono`), { userId: 'dono', permissions: [] });
    });
    await assertFails(uploadString(ref(storageOf('dono'), `tenants/${TENANT}/invoices/nf1/1700000005_x.pdf`), 'x'));
  });

  it('ninguém grava POR CIMA de um arquivo anexado — para o Storage, sobrescrever é `create`', async () => {
    await assertFails(uploadString(ref(storageOf('editor'), FILE), 'outro conteúdo'));
    await assertFails(uploadString(ref(storageOf('dono'), FILE), 'outro conteúdo'));
  });
});

describe('área de espera do portal', () => {
  const staging = `tenants/${TENANT}/portalUploads/convidado/u1`;

  beforeEach(async () => {
    await seed(env, { users: { convidado: {} }, records: { [TENANT]: { 'portalUsers/convidado': { userId: 'convidado' } } } });
  });

  it('o convidado envia uma vez, e não troca o que enviou', async () => {
    await assertSucceeds(uploadString(ref(storageOf('convidado'), staging), 'pdf'));
    await assertFails(uploadString(ref(storageOf('convidado'), staging), 'outro'));
  });
});

describe('logo do escritório', () => {
  const logo = (name: string) => `tenants/${TENANT}/branding/logo/${name}`;

  it('envia quem altera o escritório, só imagem, e ninguém apaga', async () => {
    await assertSucceeds(uploadString(ref(storageOf('gerente'), logo('a.png')), 'png', 'raw', { contentType: 'image/png' }));
    await assertFails(uploadString(ref(storageOf('gerente'), logo('b.pdf')), 'pdf', 'raw', { contentType: 'application/pdf' }));
    await assertFails(uploadString(ref(storageOf('editor'), logo('c.png')), 'png', 'raw', { contentType: 'image/png' }));
    await assertFails(deleteObject(ref(storageOf('gerente'), logo('a.png'))));
    await assertFails(uploadString(ref(storageOf('gerente'), logo('a.png')), 'png', 'raw', { contentType: 'image/png' }));
  });

  it('a pasta do logo não cai no curinga dos registros', async () => {
    await assertFails(uploadString(ref(storageOf('editor'), `tenants/${TENANT}/branding/x/y.png`), 'png', 'raw', { contentType: 'image/png' }));
  });
});

describe('mensagens de e-mail guardadas', () => {
  const RAW = `tenants/${TENANT}/mail_messages/abc123/message.eml`;

  // A mensagem pode ser da caixa pessoal de um membro: nem o dono do escritório, com o curinga, a lê pelo
  // SDK. Quem a lê é o passo que salva o anexo, no servidor.
  it('ninguém lê, envia nem apaga pelo SDK — nem o dono', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await uploadString(ref(context.storage() as unknown as FirebaseStorage, RAW), 'From: a@b.com');
    });
    for (const uid of ['dono', 'editor']) {
      await assertFails(getMetadata(ref(storageOf(uid), RAW)));
      await assertFails(uploadString(ref(storageOf(uid), `tenants/${TENANT}/mail_messages/outra/message.eml`), 'x'));
      await assertFails(deleteObject(ref(storageOf(uid), RAW)));
    }
  });
});

describe('arquivos enviados ao assistente', () => {
  const upload = (uid: string, id = 'a1', tenantId = TENANT) => `assistantUploads/${tenantId}/${uid}/${id}`;

  it('envia quem usa o assistente, na própria pasta — o dono e o SYSTEM também', async () => {
    for (const uid of ['conversa', 'dono', 'sys']) {
      await assertSucceeds(uploadString(ref(storageOf(uid), upload(uid)), 'foto'));
    }
    await assertFails(uploadString(ref(storageOf('editor'), upload('editor')), 'foto'));
    await assertFails(uploadString(ref(storageOf('conversa'), upload('dono', 'a2')), 'foto'));
    await assertFails(uploadString(ref(storageOf('conversa'), upload('conversa', 'a2', 'outro-escritorio')), 'foto'));
  });

  it('ninguém lê pelo SDK nem troca o enviado; apaga só quem enviou', async () => {
    await assertSucceeds(uploadString(ref(storageOf('conversa'), upload('conversa')), 'foto'));
    await assertFails(uploadString(ref(storageOf('conversa'), upload('conversa')), 'outra'));
    for (const uid of ['conversa', 'dono', 'sys']) await assertFails(getMetadata(ref(storageOf(uid), upload('conversa'))));
    await assertFails(deleteObject(ref(storageOf('dono'), upload('conversa'))));
    await assertSucceeds(deleteObject(ref(storageOf('conversa'), upload('conversa'))));
  });
});
