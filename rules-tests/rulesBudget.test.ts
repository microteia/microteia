import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { TENANT, asUser, seed } from './helpers';

/**
 * O ORÇAMENTO das regras de registro (#125). O Firestore avalia no máximo 1000 expressões por
 * requisição e, passado o teto, RECUSA — a mensagem é "maximum of 1000 expressions", não uma condição
 * falsa. Cada declaração da tela (visibilidade, campos do membro, janela de edição, trava) soma custo à
 * mesma regra, e foi assim que o membro que só etiqueta e o supervisor com `read-all` deixaram de gravar
 * sem que regra nenhuma estivesse errada.
 *
 * Passar não basta: o caso que passa com 990 expressões quebra na próxima declaração. Por isso o
 * arquivo REAL de regras é carregado com uma FOLGA injetada no início de `create`, `update` e `delete`
 * dos registros — `MARGIN_CONDITIONS` comparações que sempre valem —, e os piores casos declarados têm
 * de passar mesmo assim. A calibração abaixo prova que a folga é contada; sem ela, este arquivo
 * provaria coisa nenhuma.
 */

/** ≈150 expressões: a calibração mede 200 comparações ≈ o teto inteiro. */
const MARGIN_CONDITIONS = 30;

/**
 * Árvore balanceada de `1 == 1`. Uma corrente linear de `&&` é recusada pelo compilador de regras
 * ("Expression is too complex to evaluate safely") muito antes de custar o que precisamos.
 */
const alwaysTrue = (count: number): string =>
  count === 1
    ? '1 == 1'
    : `(${alwaysTrue(Math.floor(count / 2))}) && (${alwaysTrue(count - Math.floor(count / 2))})`;

const RECORDS_BLOCK = 'match /{screenCollection}/{recordId} {';
const FIRST_SUBCOLLECTION = 'match /notes/{noteId} {';

/** As regras de produção com a folga nas três escritas do registro, e as duas portas da calibração. */
const rulesWithMargin = (): string => {
  const rules = readFileSync('firestore.rules', 'utf8');
  const start = rules.indexOf(RECORDS_BLOCK);
  const end = rules.indexOf(FIRST_SUBCOLLECTION, start);
  if (start < 0 || end < 0) throw new Error('bloco dos registros não encontrado em firestore.rules');
  let injected = 0;
  const block = rules.slice(start, end).replace(/allow (create|update|delete): if /g, (_, action: string) => {
    injected += 1;
    return `allow ${action}: if budgetMargin() && `;
  });
  if (injected !== 3) throw new Error(`esperadas 3 escritas no bloco dos registros, achadas ${injected}`);
  const anchor = 'match /databases/{database}/documents {';
  const prelude = [
    anchor,
    `    function budgetMargin() { return ${alwaysTrue(MARGIN_CONDITIONS)}; }`,
    `    match /budgetCalibration/under { allow update: if ${alwaysTrue(190)}; }`,
    `    match /budgetCalibration/over { allow update: if ${alwaysTrue(210)}; }`,
  ].join('\n');
  return (rules.slice(0, start) + block + rules.slice(end)).replace(anchor, prelude);
};

const firestorePort = (): number => {
  const port = Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':').pop());
  return Number.isInteger(port) && port > 0 ? port : 8080;
};

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-microteia',
    firestore: { rules: rulesWithMargin(), host: '127.0.0.1', port: firestorePort() },
  });
});
afterAll(async () => { await env.cleanup(); });

const MEMBER_VISIBILITY = { userFields: ['assignee'] };
const HEAVY = {
  fields: [],
  hasTags: true,
  memberWritableFields: ['readBy'],
  editWindow: { minutes: 15 },
};

/** As três formas mais caras que uma tela pode declarar hoje. */
const SCREENS = {
  // Visibilidade própria + campos do membro + janela + trava pelo próprio estado.
  heavy: { ...HEAVY, titleSingular: 'Heavy', memberVisibility: MEMBER_VISIBILITY, lock: { field: 'status', in: ['posted'], fields: [] } },
  // A mesma, com a visibilidade herdada de uma raiz: lê a tela da raiz e o registro da raiz.
  inherited: {
    ...HEAVY,
    titleSingular: 'Inherited',
    memberVisibility: { inheritFrom: { field: 'root' }, rootField: 'root', rootCollection: 'roots' },
    lock: { field: 'status', in: ['posted'], fields: [] },
  },
  // Filha que segue a trava do pai: lê a tela do pai e o registro do pai.
  child: {
    ...HEAVY,
    titleSingular: 'Child',
    memberVisibility: MEMBER_VISIBILITY,
    parentEntity: 'heavy',
    parentFieldKey: 'parentId',
    lock: { fromParent: true, fields: [] },
  },
} as const;
type ScreenKey = keyof typeof SCREENS;
const SCREEN_KEYS = Object.keys(SCREENS) as ScreenKey[];

const NAMED = ['tagger', 'editor', 'member'];
const recent = (): Timestamp => Timestamp.fromMillis(Date.now() - 60_000);

/** O registro como cada tela o espera: nomeia os membros comuns, e nunca os supervisores. */
const recordOf = (screen: ScreenKey): Record<string, unknown> => ({
  assignee: NAMED,
  status: 'draft',
  tagIds: [],
  readBy: [],
  note: '',
  createdAt: recent(),
  ...(screen === 'inherited' ? { root: 'R1', visibilityRoot: 'R1' } : {}),
  ...(screen === 'child' ? { parentId: 'P1' } : {}),
});

const each = (actions: string[], extra: string[] = []): string[] =>
  [...SCREEN_KEYS.flatMap((screen) => actions.map((action) => `${screen}.${action}`)), ...extra];

beforeEach(async () => {
  await env.clearFirestore();
  await seed(env, {
    users: { tagger: {}, editor: {}, member: {}, supervisor: {}, supervisorTagger: {} },
    owners: { [TENANT]: 'owner' },
    members: {
      [TENANT]: {
        tagger: each(['read', 'tag']),
        editor: each(['read', 'create', 'update', 'delete']),
        member: each(['read']),
        // Vê tudo sem estar nomeado: é o ramo mais caro de `seesRecord`.
        supervisor: each(['read', 'create', 'update', 'delete', 'read-all'], ['roots.read', 'roots.read-all']),
        supervisorTagger: each(['read', 'tag', 'read-all'], ['roots.read', 'roots.read-all']),
      },
    },
    screens: {
      [TENANT]: { ...SCREENS, roots: { titleSingular: 'Root', fields: [], memberVisibility: MEMBER_VISIBILITY } },
    },
    records: {
      [TENANT]: {
        ...Object.fromEntries(SCREEN_KEYS.map((screen) => [`${screen}/r1`, recordOf(screen)])),
        'roots/R1': { assignee: NAMED },
        'heavy/P1': { ...recordOf('heavy') },
      },
    },
    root: { 'budgetCalibration/under': { v: 0 }, 'budgetCalibration/over': { v: 0 } },
  });
});

const at = (uid: string, path: string) => doc(asUser(env, uid), path);
const record = (screen: ScreenKey, id = 'r1'): string => `tenants/${TENANT}/${screen}/${id}`;

/**
 * Recusa por orçamento falha com o código de permissão, igual a uma recusa de verdade: só a mensagem
 * as separa, e é ela que este arquivo precisa ver para dizer o que quebrou.
 */
const succeeds = async (write: Promise<unknown>): Promise<void> => {
  try {
    await write;
  } catch (error) {
    const message = String((error as Error).message);
    throw new Error(message.includes('1000 expressions') ? `orçamento estourado: ${message}` : message, { cause: error });
  }
};

describe('orçamento das regras — calibração', () => {
  it('a folga injetada é contada: 190 comparações cabem, 210 estouram o teto', async () => {
    await succeeds(updateDoc(at('member', 'budgetCalibration/under'), { v: 1 }));
    await expect(updateDoc(at('member', 'budgetCalibration/over'), { v: 1 })).rejects.toThrow(/1000 expressions/);
  });
});

type Write = (screen: ScreenKey) => Promise<unknown>;

/** Cada escrita que uma tela pesada tem de aceitar, por quem a faz. */
const CASES: Record<string, { title: string; write: Write }> = {
  'tag-named': {
    title: 'quem só etiqueta, nomeado no registro, etiqueta',
    write: (screen) => updateDoc(at('tagger', record(screen)), { tagIds: ['t1'] }),
  },
  'tag-read-all': {
    title: 'quem só etiqueta e vê tudo por read-all, sem estar nomeado, etiqueta',
    write: (screen) => updateDoc(at('supervisorTagger', record(screen)), { tagIds: ['t1'] }),
  },
  'tag-editor': {
    title: 'quem edita etiqueta pelo ramo de edição',
    write: (screen) => updateDoc(at('editor', record(screen)), { tagIds: ['t1'] }),
  },
  'update-named': {
    title: 'quem edita, nomeado, altera um campo',
    write: (screen) => updateDoc(at('editor', record(screen)), { note: 'x' }),
  },
  'update-read-all': {
    title: 'o supervisor com read-all, sem estar nomeado, altera um campo',
    write: (screen) => updateDoc(at('supervisor', record(screen)), { note: 'x' }),
  },
  'member-writable': {
    title: 'o membro sem edição grava o campo que a tela lhe abre',
    write: (screen) => updateDoc(at('member', record(screen)), { readBy: ['member'] }),
  },
  create: {
    title: 'quem edita cria um registro',
    // A janela de edição exige o instante do servidor na criação.
    write: (screen) => setDoc(at('editor', record(screen, 'r2')), { ...recordOf(screen), createdAt: serverTimestamp() }),
  },
  'delete-named': {
    title: 'quem edita exclui',
    write: (screen) => deleteDoc(at('editor', record(screen))),
  },
  'delete-read-all': {
    title: 'o supervisor com read-all, sem estar nomeado, exclui',
    write: (screen) => deleteDoc(at('supervisor', record(screen))),
  },
};

/**
 * O que AINDA estoura a folga — o defeito da #125, medido, à espera das fases da correção. A lista só
 * encolhe: o caso daqui é cobrado a estourar PELO TETO, então a fase que o resolve reprova até tirá-lo
 * da lista, e nenhum caso fora dela pode passar a estourar.
 */
const KNOWN_OVER_BUDGET = new Set([
  'heavy:tag-named', 'heavy:tag-read-all', 'heavy:update-read-all', 'heavy:member-writable',
  'inherited:tag-named', 'inherited:tag-read-all', 'inherited:tag-editor', 'inherited:update-named',
  'inherited:update-read-all', 'inherited:member-writable', 'inherited:delete-read-all',
  'child:tag-named', 'child:tag-read-all', 'child:update-named', 'child:update-read-all',
  'child:member-writable', 'child:delete-read-all',
]);

describe.each(SCREEN_KEYS)('orçamento das regras — tela %s, com folga', (screen) => {
  for (const [key, { title, write }] of Object.entries(CASES)) {
    if (KNOWN_OVER_BUDGET.has(`${screen}:${key}`)) {
      it(`${title} — AINDA estoura a folga (#125)`, async () => {
        await expect(write(screen)).rejects.toThrow(/1000 expressions/);
      });
    } else {
      it(title, async () => {
        await succeeds(write(screen));
      });
    }
  }
});
