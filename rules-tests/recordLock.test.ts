import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import { TENANT, asUser, seed, testEnv } from './helpers';

/**
 * A trava por estado (`lock`, #124) como SEGURANÇA: o que vale contra quem grava direto no banco. A
 * saída declarada (`unlockedBy`) é de automação, que grava pelo Admin SDK — aqui NENHUM cliente passa,
 * nem o dono.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

const FATURAS = ['faturas.read', 'faturas.create', 'faturas.update', 'faturas.delete', 'faturas.tag'];

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { membro: {}, etiquetador: {} },
    owners: { [TENANT]: 'dono' },
    members: {
      [TENANT]: {
        membro: [...FATURAS, 'pedidos.read', 'pedidos.update', 'pedidos.delete', 'quebradas.read', 'quebradas.update', 'quebradas.delete', 'semTrava.update'],
        etiquetador: ['faturas.read', 'faturas.tag'],
      },
    },
    screens: {
      [TENANT]: {
        faturas: {
          titleSingular: 'Fatura',
          fields: [],
          lock: { field: 'status', in: ['posted'], fields: ['nota'], delete: true, unlockedBy: ['com.acme/wf-reopen'] },
          memberWritableFields: ['lidaPor'],
        },
        pedidos: { titleSingular: 'Pedido', fields: [], lock: { field: 'confirmado', in: [true] } },
        quebradas: { titleSingular: 'Quebrada', fields: [], lock: { field: 'status', in: 'posted' } },
        semTrava: { titleSingular: 'Cadastro', fields: [] },
      },
    },
    records: {
      [TENANT]: {
        'faturas/rascunho': { status: 'draft', valor: 10, nota: '', lidaPor: [], tagIds: [] },
        'faturas/lancada': { status: 'posted', valor: 10, nota: '', lidaPor: [], tagIds: [] },
        'pedidos/confirmado': { confirmado: true, valor: 10 },
        'quebradas/rascunho': { status: 'draft', valor: 10 },
        'semTrava/qualquer': { status: 'posted', valor: 10 },
      },
    },
  });
});

const record = (uid: string, path: string) => doc(asUser(env, uid), `tenants/${TENANT}/${path}`);

describe('trava por estado — alteração', () => {
  it('fora do estado travado, altera — inclusive levando o registro PARA ele', async () => {
    await assertSucceeds(updateDoc(record('membro', 'faturas/rascunho'), { valor: 20 }));
    await assertSucceeds(updateDoc(record('membro', 'faturas/rascunho'), { status: 'posted' }));
  });

  it('no estado travado, recusa o conteúdo — nem o dono passa', async () => {
    await assertFails(updateDoc(record('membro', 'faturas/lancada'), { valor: 20 }));
    await assertFails(updateDoc(record('dono', 'faturas/lancada'), { valor: 20 }));
  });

  it('nenhum cliente tira o registro do estado: a saída é a automação, pelo servidor', async () => {
    await assertFails(updateDoc(record('membro', 'faturas/lancada'), { status: 'draft' }));
    await assertFails(updateDoc(record('dono', 'faturas/lancada'), { status: 'draft' }));
  });

  it('deixa o campo que a declaração libera', async () => {
    await assertSucceeds(updateDoc(record('membro', 'faturas/lancada'), { nota: 'pago em 03/12' }));
  });

  it('deixa os campos de membro e os carimbos', async () => {
    await assertSucceeds(updateDoc(record('membro', 'faturas/lancada'), { lidaPor: ['membro'], updatedVia: 'ui' }));
  });

  it('deixa quem só etiqueta etiquetar o registro travado', async () => {
    await assertSucceeds(updateDoc(record('etiquetador', 'faturas/lancada'), { tagIds: ['t1'] }));
  });

  it('o campo liberado não abre caminho para o resto', async () => {
    await assertFails(updateDoc(record('membro', 'faturas/lancada'), { nota: 'x', valor: 20 }));
  });

  it('o estado pode ser booleano', async () => {
    await assertFails(updateDoc(record('membro', 'pedidos/confirmado'), { valor: 20 }));
  });

  it('a tela sem trava não muda', async () => {
    await assertSucceeds(updateDoc(record('membro', 'semTrava/qualquer'), { valor: 20 }));
  });

  it('a declaração malformada TRAVA — mesmo o registro fora do estado', async () => {
    await assertFails(updateDoc(record('membro', 'quebradas/rascunho'), { valor: 20 }));
  });
});

describe('trava por estado — criação', () => {
  it('criar já no estado travado passa: a trava lê o registro GRAVADO, e ele ainda não existe', async () => {
    await assertSucceeds(setDoc(record('membro', 'faturas/nova'), { status: 'posted', valor: 10 }));
  });
});

describe('trava por estado — exclusão', () => {
  it('com `delete: true`, recusa excluir o registro travado — e o carimbo que vem antes', async () => {
    await assertFails(deleteDoc(record('membro', 'faturas/lancada')));
    await assertFails(deleteDoc(record('dono', 'faturas/lancada')));
    await assertFails(updateDoc(record('membro', 'faturas/lancada'), { deletedBy: 'membro', deletedByName: 'M', deletedByPhotoURL: null }));
  });

  it('fora do estado travado, exclui', async () => {
    await assertSucceeds(deleteDoc(record('membro', 'faturas/rascunho')));
  });

  it('sem `delete`, excluir segue a permissão — e o carimbo de quem exclui passa', async () => {
    await assertSucceeds(updateDoc(record('membro', 'pedidos/confirmado'), { deletedBy: 'membro', deletedByName: 'M', deletedByPhotoURL: null }));
    await assertSucceeds(deleteDoc(record('membro', 'pedidos/confirmado')));
  });

  it('a declaração malformada também trava a exclusão', async () => {
    await assertFails(deleteDoc(record('membro', 'quebradas/rascunho')));
  });
});
