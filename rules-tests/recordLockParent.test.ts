import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { TENANT, asUser, seed, testEnv } from './helpers';

/**
 * A trava que vem do pai (`lock: { fromParent: true }`, #124, fase 3) como SEGURANÇA: com a fatura
 * lançada, nenhum cliente cria linha nela, altera ou exclui as que tem, nem muda uma linha de fatura —
 * nem o dono. A saída é a da fatura (`unlockedBy` dela), pelo servidor.
 *
 * O ramo do pai lê a tela do pai e o registro do pai: são duas leituras a mais por gravação, e o caso
 * mais caro (mudar a linha de fatura) está aqui para provar que cabe no teto de acessos e de expressões.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

const HOUR_AGO = (): Timestamp => Timestamp.fromMillis(Date.now() - 60 * 60_000);
const documentOf = (record: string): Record<string, unknown> => ({
  name: 'nota.pdf',
  url: 'https://example.test/nota.pdf',
  storagePath: `tenants/${TENANT}/${record}/1700000000_nota.pdf`,
  createdBy: 'membro',
  createdByName: 'Membro',
  createdAt: HOUR_AGO(),
  sha256: 'a'.repeat(64),
});

const CRUD = (collection: string): string[] =>
  ['read', 'create', 'update', 'delete'].map((action) => `${collection}.${action}`);
const CHILD = (parentEntity: string, lock: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  titleSingular: 'Linha', fields: [], parentEntity, parentFieldKey: 'paiId', lock, ...extra,
});

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { membro: {}, etiquetador: {} },
    owners: { [TENANT]: 'dono' },
    members: {
      [TENANT]: {
        membro: [
          ...CRUD('linhas'), ...CRUD('subitens'), ...CRUD('anotacoes'), ...CRUD('quebradas'), ...CRUD('deQuebrado'),
          'faturas.read', 'faturas.update',
        ],
        etiquetador: ['linhas.read', 'linhas.tag'],
      },
    },
    screens: {
      [TENANT]: {
        faturas: { titleSingular: 'Fatura', fields: [], lock: { field: 'status', in: ['posted'] } },
        linhas: CHILD('faturas', { fromParent: true, fields: ['obs'] }, { memberWritableFields: ['lidaPor'], hasDocuments: true }),
        // Um nível só: o pai que também segue o próprio pai não trava ninguém.
        subitens: CHILD('linhas', { fromParent: true }),
        cadastros: { titleSingular: 'Cadastro', fields: [] },
        anotacoes: CHILD('cadastros', { fromParent: true }),
        quebradas: CHILD('faturas', { fromParent: true, fields: 'obs' }),
        paiQuebrado: { titleSingular: 'Pai', fields: [], lock: { field: 'status', in: 'posted' } },
        deQuebrado: CHILD('paiQuebrado', { fromParent: true }),
      },
    },
    records: {
      [TENANT]: {
        'faturas/aberta': { status: 'draft' },
        'faturas/outra': { status: 'draft' },
        'faturas/lancada': { status: 'posted' },
        'linhas/daAberta': { paiId: 'aberta', valor: 1, obs: '', lidaPor: [], tagIds: [] },
        'linhas/daLancada': { paiId: 'lancada', valor: 1, obs: '', lidaPor: [], tagIds: [] },
        'linhas/orfa': { paiId: 'sumiu', valor: 1 },
        'subitens/s1': { paiId: 'daLancada', valor: 1 },
        'cadastros/c1': { status: 'posted' },
        'anotacoes/a1': { paiId: 'c1', valor: 1 },
        'quebradas/q1': { paiId: 'aberta', valor: 1 },
        'paiQuebrado/p1': { status: 'draft' },
        'deQuebrado/d1': { paiId: 'p1', valor: 1 },
      },
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore() as unknown as Firestore;
    for (const record of ['linhas/daAberta', 'linhas/daLancada']) {
      await setDoc(doc(db, `tenants/${TENANT}/${record}/documents/d1`), documentOf(record));
    }
  });
});

const at = (uid: string, path: string) => doc(asUser(env, uid), `tenants/${TENANT}/${path}`);

describe('trava do pai — criação', () => {
  it('nenhum cliente cria linha na fatura lançada — nem o dono; na aberta, cria', async () => {
    await assertFails(setDoc(at('membro', 'linhas/nova'), { paiId: 'lancada', valor: 1 }));
    await assertFails(setDoc(at('dono', 'linhas/nova'), { paiId: 'lancada', valor: 1 }));
    await assertSucceeds(setDoc(at('membro', 'linhas/nova'), { paiId: 'aberta', valor: 1 }));
  });

  it('sem pai, ou com pai que não existe, cria', async () => {
    await assertSucceeds(setDoc(at('membro', 'linhas/semPai'), { valor: 1 }));
    await assertSucceeds(setDoc(at('membro', 'linhas/doSumido'), { paiId: 'sumiu', valor: 1 }));
  });
});

describe('trava do pai — alteração', () => {
  it('a linha da fatura lançada não muda — nem pelo dono; a da aberta, muda', async () => {
    await assertFails(updateDoc(at('membro', 'linhas/daLancada'), { valor: 2 }));
    await assertFails(updateDoc(at('dono', 'linhas/daLancada'), { valor: 2 }));
    await assertSucceeds(updateDoc(at('membro', 'linhas/daAberta'), { valor: 2 }));
  });

  it('deixa o campo liberado, os de membro, os carimbos e as etiquetas', async () => {
    await assertSucceeds(updateDoc(at('membro', 'linhas/daLancada'), { obs: 'conferida', updatedVia: 'ui' }));
    await assertSucceeds(updateDoc(at('membro', 'linhas/daLancada'), { lidaPor: ['membro'] }));
    await assertSucceeds(updateDoc(at('etiquetador', 'linhas/daLancada'), { tagIds: ['t1'] }));
  });

  it('o campo liberado não abre caminho para o resto', async () => {
    await assertFails(updateDoc(at('membro', 'linhas/daLancada'), { obs: 'x', valor: 2 }));
  });

  it('mudar a linha de fatura pergunta pelas duas', async () => {
    await assertFails(updateDoc(at('membro', 'linhas/daAberta'), { paiId: 'lancada' }));
    await assertFails(updateDoc(at('membro', 'linhas/daLancada'), { paiId: 'aberta' }));
    await assertSucceeds(updateDoc(at('membro', 'linhas/daAberta'), { paiId: 'outra' }));
  });

  it('a linha órfã não trava', async () => {
    await assertSucceeds(updateDoc(at('membro', 'linhas/orfa'), { valor: 2 }));
  });

  it('lançar a fatura continua sendo da fatura: a trava do filho não trava o pai', async () => {
    await assertSucceeds(updateDoc(at('membro', 'faturas/aberta'), { status: 'posted' }));
    await assertFails(updateDoc(at('membro', 'linhas/daAberta'), { valor: 3 }));
  });
});

describe('trava do pai — exclusão', () => {
  it('a linha da fatura lançada não sai — nem o carimbo de quem exclui passa', async () => {
    await assertFails(deleteDoc(at('membro', 'linhas/daLancada')));
    await assertFails(deleteDoc(at('dono', 'linhas/daLancada')));
    await assertFails(updateDoc(at('membro', 'linhas/daLancada'), { deletedBy: 'membro', deletedByName: 'M', deletedByPhotoURL: null }));
  });

  it('a da fatura aberta sai', async () => {
    await assertSucceeds(deleteDoc(at('membro', 'linhas/daAberta')));
  });
});

describe('trava do pai — limites declarados', () => {
  it('um nível só: o filho de quem segue o pai não trava', async () => {
    await assertSucceeds(updateDoc(at('membro', 'subitens/s1'), { valor: 2 }));
  });

  it('o pai sem trava por estado não trava os filhos', async () => {
    await assertSucceeds(updateDoc(at('membro', 'anotacoes/a1'), { valor: 2 }));
  });

  it('`fields` malformado no filho trava tudo — mesmo sob o pai aberto', async () => {
    await assertFails(updateDoc(at('membro', 'quebradas/q1'), { valor: 2 }));
    await assertFails(setDoc(at('membro', 'quebradas/nova'), { paiId: 'aberta', valor: 1 }));
    await assertFails(deleteDoc(at('membro', 'quebradas/q1')));
  });

  it('a trava malformada do pai trava os filhos', async () => {
    await assertFails(updateDoc(at('membro', 'deQuebrado/d1'), { valor: 2 }));
  });
});

describe('trava do pai — documentos', () => {
  it('o documento da linha da fatura lançada não sai; o da aberta, sai', async () => {
    await assertFails(deleteDoc(at('membro', 'linhas/daLancada/documents/d1')));
    await assertSucceeds(deleteDoc(at('membro', 'linhas/daAberta/documents/d1')));
  });
});
