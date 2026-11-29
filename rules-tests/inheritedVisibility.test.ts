import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where, type Firestore } from 'firebase/firestore';
import { TENANT, asUser, seed, testEnv } from './helpers';

/**
 * A visibilidade HERDADA (#66): a tela que declara `memberVisibility.inheritFrom` não nomeia ninguém — o
 * membro lê o registro exatamente quando lê a RAIZ dele, e a regra lê a raiz na hora. É o que faz a troca
 * de responsável da raiz valer de imediato, sem regravar registro nenhum.
 *
 * As consultas daqui têm a forma da que o repositório monta para quem herda: `visibilityRoot in [...]`.
 */
let env: RulesTestEnvironment;

beforeAll(async () => { env = await testEnv(); });
afterAll(async () => { await env.cleanup(); });

const NOTAS = ['notas.read', 'notas.create', 'notas.update'];
const CLIENTES = ['clientes.read'];
const OUTRAS = ['semraiz.read', 'cadeia.read', 'abertas.read', 'itens.read', 'itens.create', 'itens.update'];

/** A declaração como a instalação a grava: a herança e, ao lado, a raiz já resolvida. */
const herdaDeCliente = { inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' };

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { ana: {}, bia: {}, caio: {}, chefe: {} },
    owners: { [TENANT]: 'dono' },
    members: {
      [TENANT]: {
        ana: [...NOTAS, ...CLIENTES, ...OUTRAS],
        bia: [...NOTAS, ...CLIENTES, ...OUTRAS],
        // Lê a coleção das notas, e nenhuma raiz o nomeia.
        caio: ['notas.read', ...CLIENTES],
        // A supervisão é a da RAIZ: a derivada `clientes.read-all`.
        chefe: ['notas.read', ...CLIENTES, 'clientes.read-all'],
        dono: ['*'],
      },
    },
    screens: {
      [TENANT]: {
        clientes: { titleSingular: 'Cliente', fields: [], memberVisibility: { userFields: ['responsavel', 'equipe'] } },
        notas: { titleSingular: 'Nota', fields: [], hasNotes: true, memberVisibility: herdaDeCliente },
        // A herança que não resolveu (sem os campos da raiz) fecha.
        semraiz: { titleSingular: 'Sem raiz', fields: [], memberVisibility: { inheritFrom: 'parent' } },
        // Herdar de quem também herda é a cadeia — ainda não existe, e fecha.
        cadeia: {
          titleSingular: 'Cadeia',
          fields: [],
          memberVisibility: { inheritFrom: { field: 'nota' }, rootField: 'nota', rootCollection: 'notas' },
        },
        // A cadeia RESOLVIDA (#71): o item herda da nota, que herda do cliente — a raiz é o cliente, e o
        // carimbo do item é copiado da nota (`viaCollection`).
        itens: {
          titleSingular: 'Item',
          fields: [],
          memberVisibility: { inheritFrom: 'parent', rootField: 'nota', rootCollection: 'clientes', viaCollection: 'notas' },
        },
        // Raiz sem restrição nenhuma: ler a raiz é ler o registro.
        livres: { titleSingular: 'Livre', fields: [] },
        abertas: {
          titleSingular: 'Aberta',
          fields: [],
          memberVisibility: { inheritFrom: { field: 'livre' }, rootField: 'livre', rootCollection: 'livres' },
        },
      },
    },
    records: {
      [TENANT]: {
        'clientes/A': { responsavel: 'ana', equipe: [] },
        'clientes/B': { responsavel: 'bia', equipe: ['ana'] },
        'clientes/C': { responsavel: 'bia', equipe: [] },
        'notas/a1': { cliente: 'A', visibilityRoot: 'A', texto: 'a' },
        'notas/b1': { cliente: 'B', visibilityRoot: 'B', texto: 'b' },
        'notas/c1': { cliente: 'C', visibilityRoot: 'C', texto: 'c' },
        // Ainda sem carimbo — o backfill não passou por ela.
        'notas/sem-carimbo': { cliente: 'A', texto: 'x' },
        'semraiz/x': { cliente: 'A', visibilityRoot: 'A' },
        'cadeia/x': { nota: 'a1', visibilityRoot: 'a1' },
        'livres/L': {},
        'itens/i1': { nota: 'a1', visibilityRoot: 'A' },
        'itens/i3': { nota: 'c1', visibilityRoot: 'C' },
        'abertas/x': { livre: 'L', visibilityRoot: 'L' },
      },
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore() as unknown as Firestore;
    await setDoc(doc(db, `tenants/${TENANT}/notas/a1/notes/n1`), { texto: 'nota' });
    await setDoc(doc(db, `tenants/${TENANT}/notas/c1/notes/n1`), { texto: 'nota' });
  });
});

const record = (uid: string, path: string) => doc(asUser(env, uid), `tenants/${TENANT}/${path}`);
const notas = (uid: string) => collection(asUser(env, uid), `tenants/${TENANT}/notas`);

const asAdmin = async (path: string, data: Record<string, unknown>): Promise<void> => {
  await env.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore() as unknown as Firestore, `tenants/${TENANT}/${path}`), data);
  });
};

describe('visibilidade herdada — o documento', () => {
  it('lê quem a raiz nomeia, pelo campo simples ou pelo `multi`', async () => {
    await assertSucceeds(getDoc(record('ana', 'notas/a1')));
    await assertSucceeds(getDoc(record('ana', 'notas/b1')));
  });

  it('quem a raiz não nomeia não lê, ainda que leia a coleção', async () => {
    await assertFails(getDoc(record('ana', 'notas/c1')));
    await assertFails(getDoc(record('caio', 'notas/a1')));
  });

  it('a supervisão é a da raiz; o dono lê tudo', async () => {
    await assertSucceeds(getDoc(record('chefe', 'notas/c1')));
    await assertSucceeds(getDoc(record('dono', 'notas/c1')));
  });

  it('a raiz apagada fecha o registro para quem era nomeado, e não para quem supervisiona', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore() as unknown as Firestore, `tenants/${TENANT}/notas/a1`), { visibilityRoot: 'apagado', cliente: 'apagado' });
    });
    await assertFails(getDoc(record('ana', 'notas/a1')));
    await assertSucceeds(getDoc(record('chefe', 'notas/a1')));
  });

  it('o registro ainda sem carimbo fica fechado para quem não supervisiona', async () => {
    await assertFails(getDoc(record('ana', 'notas/sem-carimbo')));
    await assertSucceeds(getDoc(record('chefe', 'notas/sem-carimbo')));
  });

  it('as anotações seguem o registro', async () => {
    await assertSucceeds(getDoc(record('ana', 'notas/a1/notes/n1')));
    await assertFails(getDoc(record('ana', 'notas/c1/notes/n1')));
  });
});

describe('visibilidade herdada — a troca de responsável vale na hora', () => {
  it('a raiz que passa a nomear abre todos os registros dela, sem regravar nenhum', async () => {
    await assertFails(getDoc(record('ana', 'notas/c1')));
    await asAdmin('clientes/C', { responsavel: 'ana' });
    await assertSucceeds(getDoc(record('ana', 'notas/c1')));
    await assertSucceeds(getDocs(query(notas('ana'), where('visibilityRoot', '==', 'C'))));
  });

  it('a raiz que deixa de nomear fecha', async () => {
    await asAdmin('clientes/A', { responsavel: 'bia' });
    await assertFails(getDoc(record('ana', 'notas/a1')));
  });
});

describe('visibilidade herdada — a consulta', () => {
  it('prova a consulta por lote de raízes que nomeiam quem consulta', async () => {
    await assertSucceeds(getDocs(query(notas('ana'), where('visibilityRoot', 'in', ['A', 'B']))));
    await assertSucceeds(getDocs(query(notas('ana'), where('visibilityRoot', '==', 'A'))));
  });

  it('recusa a consulta que inclui uma raiz alheia, e a sem filtro', async () => {
    await assertFails(getDocs(query(notas('ana'), where('visibilityRoot', 'in', ['A', 'C']))));
    await assertFails(getDocs(notas('ana')));
  });

  it('quem supervisiona a raiz consulta sem filtro', async () => {
    await assertSucceeds(getDocs(notas('chefe')));
  });
});

describe('visibilidade herdada — a gravação', () => {
  it('cria com o carimbo igual à referência, numa raiz que vê', async () => {
    await assertSucceeds(setDoc(record('ana', 'notas/nova'), { cliente: 'A', visibilityRoot: 'A' }));
  });

  it('recusa a raiz que não vê, o carimbo diferente da referência e a falta de carimbo', async () => {
    await assertFails(setDoc(record('ana', 'notas/n1'), { cliente: 'C', visibilityRoot: 'C' }));
    await assertFails(setDoc(record('ana', 'notas/n2'), { cliente: 'A', visibilityRoot: 'C' }));
    await assertFails(setDoc(record('ana', 'notas/n3'), { cliente: 'A' }));
  });

  it('altera o que não toca a raiz, inclusive o registro ainda sem carimbo de quem supervisiona', async () => {
    await assertSucceeds(updateDoc(record('ana', 'notas/a1'), { texto: 'outro' }));
  });

  it('move para outra raiz que vê, com o carimbo junto', async () => {
    await assertSucceeds(updateDoc(record('ana', 'notas/a1'), { cliente: 'B', visibilityRoot: 'B' }));
  });

  it('recusa mover para a raiz que não vê, e mover sem o carimbo ou só o carimbo', async () => {
    await assertFails(updateDoc(record('ana', 'notas/a1'), { cliente: 'C', visibilityRoot: 'C' }));
    await assertFails(updateDoc(record('ana', 'notas/a1'), { cliente: 'B' }));
    await assertFails(updateDoc(record('ana', 'notas/a1'), { visibilityRoot: 'B' }));
  });
});

describe('visibilidade herdada — o que não resolve fecha, a raiz aberta abre', () => {
  it('herança sem a raiz resolvida fecha', async () => {
    await assertFails(getDoc(record('ana', 'semraiz/x')));
  });

  it('herdar de quem também herda (a cadeia) fecha', async () => {
    await assertFails(getDoc(record('ana', 'cadeia/x')));
  });

  it('a raiz sem restrição deixa ler quem lê a coleção', async () => {
    await assertSucceeds(getDoc(record('ana', 'abertas/x')));
  });
});

describe('visibilidade herdada pela cadeia (#71)', () => {
  it('lê o item cuja raiz última nomeia — a regra lê o cliente direto, a qualquer profundidade', async () => {
    await assertSucceeds(getDoc(record('ana', 'itens/i1')));
    await assertFails(getDoc(record('ana', 'itens/i3')));
    await assertSucceeds(getDocs(query(collection(asUser(env, 'ana'), `tenants/${TENANT}/itens`), where('visibilityRoot', '==', 'A'))));
  });

  it('cria com o carimbo da nota; recusa o carimbo que não é o da nota', async () => {
    await assertSucceeds(setDoc(record('ana', 'itens/novo'), { nota: 'a1', visibilityRoot: 'A' }));
    await assertFails(setDoc(record('ana', 'itens/errado'), { nota: 'a1', visibilityRoot: 'B' }));
    await assertFails(setDoc(record('ana', 'itens/alheio'), { nota: 'c1', visibilityRoot: 'C' }));
  });

  it('move para outra nota levando o carimbo dela; recusa o carimbo que não acompanha', async () => {
    await assertSucceeds(updateDoc(record('ana', 'itens/i1'), { nota: 'b1', visibilityRoot: 'B' }));
    await assertFails(updateDoc(record('ana', 'itens/i1'), { nota: 'a1', visibilityRoot: 'A2' }));
  });
});
