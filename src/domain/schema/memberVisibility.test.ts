import { describe, expect, it } from 'vitest';
import {
  MEMBER_VISIBILITY_MAX_FIELDS,
  derivesReadAllPermission,
  memberVisibilityClauses,
  memberVisibilityIssues,
  readMemberVisibility,
  readerSeesAll,
  readerSeesRecord,
  readerSeesRecords,
  readerSeesWholeCollection,
  recordNamesMember,
  resolveMemberVisibility,
  resolveVisibilityRoot,
  governingBypass,
  governingVisibility,
  VISIBILITY_ROOT_BATCH,
  visibilityFilterFor,
  visibilityRootBatches,
  visibilityRootStamp,
  type MemberVisibilityLookup,
  type MemberVisibilitySpec,
} from './memberVisibility';
import { createSchemaContext } from './screenEntity';

const SPEC = { userFields: ['emissor', 'equipe'] };
const ana = { uid: 'ana', permissions: ['respostas.read'] };

describe('readMemberVisibility — a declaração como a regra a lê', () => {
  it('ausente não restringe', () => {
    expect(readMemberVisibility(undefined)).toBeNull();
    expect(readMemberVisibility(null)).toBeNull();
  });

  it('malformada fecha: o que não é mapa, ou `userFields` que não é lista, não nomeia ninguém', () => {
    expect(readMemberVisibility('emissor')).toEqual({ userFields: [] });
    expect(readMemberVisibility({ userFields: 'emissor' })).toEqual({ userFields: [] });
  });

  it('só as quatro primeiras posições contam, e cada uma só se for texto', () => {
    expect(readMemberVisibility({ userFields: ['a', 2, 'b', 'c', 'd', 'e'] })).toEqual({ userFields: ['a', 'b', 'c'] });
    expect(MEMBER_VISIBILITY_MAX_FIELDS).toBe(4);
  });

  it('`bypassPermission` só vale como texto; fora disso, a supervisão é a derivada', () => {
    expect(readMemberVisibility({ userFields: ['a'], bypassPermission: 'x.supervise' }))
      .toEqual({ userFields: ['a'], bypassPermission: 'x.supervise' });
    expect(readMemberVisibility({ userFields: ['a'], bypassPermission: 7 })).toEqual({ userFields: ['a'] });
    expect(derivesReadAllPermission({ userFields: ['a'] })).toBe(true);
    expect(derivesReadAllPermission({ userFields: ['a'], bypassPermission: 'x.supervise' })).toBe(false);
    expect(derivesReadAllPermission(null)).toBe(false);
  });
});

describe('quem lê o registro', () => {
  it('o campo simples nomeia pelo valor; o `multi`, por conter', () => {
    expect(recordNamesMember({ emissor: 'ana' }, SPEC, 'ana')).toBe(true);
    expect(recordNamesMember({ emissor: 'bia', equipe: ['ana', 'caio'] }, SPEC, 'ana')).toBe(true);
    expect(recordNamesMember({ emissor: 'bia', equipe: [] }, SPEC, 'ana')).toBe(false);
  });

  it('um mapa com o uid como chave não nomeia ninguém — como `hasAny` na regra', () => {
    expect(recordNamesMember({ emissor: { ana: true } }, SPEC, 'ana')).toBe(false);
  });

  it('uid vazio nunca é nomeado, ainda que o campo esteja vazio', () => {
    expect(recordNamesMember({ emissor: '' }, SPEC, '')).toBe(false);
  });

  it('sem declaração, ou sem leitor (a automação), lê tudo', () => {
    expect(readerSeesRecord(null, 'respostas', ana, { emissor: 'bia' })).toBe(true);
    expect(readerSeesRecord(SPEC, 'respostas', undefined, { emissor: 'bia' })).toBe(true);
  });

  it('a supervisão é a declarada, ou `<coleção>.read-all`; o curinga do dono passa sempre', () => {
    expect(readerSeesAll(SPEC, 'respostas', ['respostas.read-all'])).toBe(true);
    expect(readerSeesAll({ ...SPEC, bypassPermission: 'x.supervise' }, 'respostas', ['respostas.read-all'])).toBe(false);
    expect(readerSeesAll({ ...SPEC, bypassPermission: 'x.supervise' }, 'respostas', ['x.supervise'])).toBe(true);
    expect(readerSeesAll(SPEC, 'respostas', ['*'])).toBe(true);
    expect(readerSeesRecord(SPEC, 'respostas', ana, { emissor: 'bia' })).toBe(false);
  });

  it('o filtro do cliente só existe para quem não supervisiona', () => {
    const lookup: MemberVisibilityLookup = (collection) => (collection === 'respostas' ? SPEC : null);
    const none = () => null;
    expect(visibilityFilterFor(lookup, 'respostas', ana, none)).toEqual({ uid: 'ana', spec: SPEC });
    expect(visibilityFilterFor(lookup, 'respostas', { uid: 'chefe', permissions: ['respostas.read-all'] }, none)).toBeNull();
    expect(visibilityFilterFor(lookup, 'aberta', ana, none)).toBeNull();
  });
});

describe('memberVisibilityClauses', () => {
  it('um `==` e um `array-contains` por campo — o campo que virou `multi` guarda as duas formas', () => {
    expect(memberVisibilityClauses(SPEC)).toEqual([
      { field: 'emissor', op: '==' },
      { field: 'emissor', op: 'array-contains' },
      { field: 'equipe', op: '==' },
      { field: 'equipe', op: 'array-contains' },
    ]);
  });

  it('sem campo, sem termo — e o repositório não consulta', () => {
    expect(memberVisibilityClauses({ userFields: [] })).toEqual([]);
  });
});

describe('memberVisibilityIssues — o que o `check` e o Form Design cobram', () => {
  const fields = [
    { key: 'emissor', type: 'reference', refEntity: 'members' },
    { key: 'equipe', type: 'reference', refEntity: 'members', multi: true },
    { key: 'cliente', type: 'reference', refEntity: 'clientes' },
    { key: 'nome', type: 'text' },
  ];

  it('a declaração certa passa', () => {
    expect(memberVisibilityIssues({ userFields: ['emissor', 'equipe'], bypassPermission: 'x.supervise' }, fields)).toEqual([]);
  });

  it('cada defeito tem nome', () => {
    expect(memberVisibilityIssues('emissor', fields)).toEqual([{ code: 'shape' }]);
    expect(memberVisibilityIssues({ userFields: [] }, fields)).toEqual([{ code: 'fields-empty' }]);
    expect(memberVisibilityIssues({ userFields: ['emissor', 'emissor'] }, fields))
      .toEqual([{ code: 'field-duplicate', subject: 'emissor' }]);
    expect(memberVisibilityIssues({ userFields: ['dono'] }, fields)).toEqual([{ code: 'field-unknown', subject: 'dono' }]);
    expect(memberVisibilityIssues({ userFields: ['cliente', 'nome'] }, fields)).toEqual([
      { code: 'field-not-member', subject: 'cliente' },
      { code: 'field-not-member', subject: 'nome' },
    ]);
    expect(memberVisibilityIssues({ userFields: ['emissor'], bypassPermission: 'supervisiona' }, fields))
      .toEqual([{ code: 'bypass-invalid', subject: 'supervisiona' }]);
  });

  it('mais de quatro campos é recusa: a regra nunca leria o quinto', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, type: 'reference', refEntity: 'members' }));
    expect(memberVisibilityIssues({ userFields: many.map((one) => one.key) }, many)).toEqual([{ code: 'fields-too-many' }]);
  });
});

describe('resolveMemberVisibility', () => {
  it('é a do documento da COLEÇÃO, e não a da tela que a apresenta', () => {
    const ctx = createSchemaContext([
      { id: 'respostas', titleSingular: 'R', titleFieldKey: 'x', fields: [], memberVisibility: SPEC },
      { id: 'caixa', collection: 'respostas', titleSingular: 'Caixa', titleFieldKey: 'x', fields: [], memberVisibility: null },
    ]);
    expect(resolveMemberVisibility(ctx, 'respostas')).toEqual(SPEC);
    expect(resolveMemberVisibility(ctx, 'outra')).toBeNull();
  });
});


// ─── A herança (#66) ─────────────────────────────────────────────────────────────────────────────

/** A declaração como a instalação a grava: a herança, e a raiz resolvida ao lado. */
const NOTAS: MemberVisibilitySpec = { userFields: [], inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' };
const CLIENTES: MemberVisibilitySpec = { userFields: ['responsavel', 'equipe'] };
const declarations: Record<string, MemberVisibilitySpec> = { notas: NOTAS, clientes: CLIENTES };
const lookup: MemberVisibilityLookup = (collection) => declarations[collection] ?? null;
const roots: Record<string, Record<string, unknown>> = {
  A: { responsavel: 'ana', equipe: [] },
  B: { responsavel: 'bia', equipe: ['ana'] },
  C: { responsavel: 'bia', equipe: [] },
};
const loadRoots = async (_collection: string, ids: readonly string[]) =>
  new Map(ids.map((id) => [id, roots[id] ?? null] as const));

describe('readMemberVisibility / resolveVisibilityRoot — a herança como a regra a lê', () => {
  it('lê a herança e a raiz resolvida; não lê `userFields` ao lado dela', () => {
    expect(readMemberVisibility({ ...NOTAS, userFields: ['emissor'] })).toEqual(NOTAS);
  });

  it('a herança declarada e ainda não resolvida não cai na leitura por campos', () => {
    expect(readMemberVisibility({ inheritFrom: 'parent' })).toEqual({ userFields: [], inheritFrom: 'parent' });
  });

  it('resolve pelo campo de referência e pelo pai, e não resolve o que não existe', () => {
    const fields = [{ key: 'cliente', type: 'reference', refEntity: 'clientes' }, { key: 'nome', type: 'text' }];
    expect(resolveVisibilityRoot({ inheritFrom: { field: 'cliente' } }, { fields }))
      .toEqual({ inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' });
    expect(resolveVisibilityRoot({ inheritFrom: 'parent' }, { fields, parentEntity: 'lotes', parentFieldKey: 'lote' }))
      .toEqual({ inheritFrom: 'parent', rootField: 'lote', rootCollection: 'lotes' });
    expect(resolveVisibilityRoot({ inheritFrom: { field: 'nome' }, rootField: 'velho', rootCollection: 'velha' }, { fields }))
      .toEqual({ inheritFrom: { field: 'nome' } });
    expect(resolveVisibilityRoot(CLIENTES, { fields })).toBe(CLIENTES);
  });

  it('quem herda não ganha `<coleção>.read-all` — a supervisão é a da raiz', () => {
    expect(derivesReadAllPermission(NOTAS)).toBe(false);
    expect(governingBypass(lookup, 'notas')).toBe('clientes.read-all');
  });
});

describe('governingVisibility — quem decide a leitura', () => {
  it('na tela que herda, a declaração e a coleção da raiz', () => {
    expect(governingVisibility(lookup, 'notas')).toEqual({ spec: CLIENTES, collection: 'clientes', root: { field: 'cliente', collection: 'clientes' } });
  });

  it('a raiz sem restrição não restringe; a que também herda, e a herança sem raiz, fecham', () => {
    const open: MemberVisibilityLookup = (collection) => (collection === 'notas' ? NOTAS : null);
    expect(governingVisibility(open, 'notas')).toBeNull();
    const chain: MemberVisibilityLookup = (collection) => (collection === 'notas' ? NOTAS : { ...NOTAS, rootCollection: 'outra' });
    expect(governingVisibility(chain, 'notas')?.spec).toEqual({ userFields: [] });
    const unresolved: MemberVisibilityLookup = () => ({ userFields: [], inheritFrom: 'parent' });
    expect(governingVisibility(unresolved, 'notas')?.spec).toEqual({ userFields: [] });
  });
});

describe('readerSeesRecords — a pergunta da regra, lendo cada raiz uma vez', () => {
  it('lê o registro cuja raiz nomeia o leitor, e não o de raiz alheia, apagada ou sem carimbo', async () => {
    const records = [
      { visibilityRoot: 'A' }, { visibilityRoot: 'B' }, { visibilityRoot: 'C' }, { visibilityRoot: 'Z' }, {},
    ];
    const requested: string[][] = [];
    const sees = await readerSeesRecords(lookup, 'notas', ana, records, async (collection, ids) => {
      requested.push([...ids]);
      return loadRoots(collection, ids);
    });
    expect(sees).toEqual([true, true, false, false, false]);
    expect(requested).toEqual([['A', 'B', 'C', 'Z']]);
  });

  it('quem supervisiona a raiz, a automação e a coleção sem restrição não leem raiz nenhuma', async () => {
    const never = async () => { throw new Error('não deveria ler a raiz'); };
    expect(await readerSeesRecords(lookup, 'notas', { uid: 'chefe', permissions: ['clientes.read-all'] }, [{}], never)).toEqual([true]);
    expect(await readerSeesRecords(lookup, 'notas', null, [{}], never)).toEqual([true]);
    expect(await readerSeesRecords(lookup, 'aberta', ana, [{}], never)).toEqual([true]);
    expect(readerSeesWholeCollection(lookup, 'notas', { uid: 'chefe', permissions: ['clientes.read-all'] })).toBe(true);
  });
});

describe('visibilityFilterFor — o filtro do cliente na tela que herda', () => {
  it('as raízes que chegaram, em ordem; nenhuma enquanto a raiz não carregou', () => {
    expect(visibilityFilterFor(lookup, 'notas', ana, () => ['B', 'A'])).toEqual({ uid: 'ana', roots: ['A', 'B'], rootCollection: 'clientes' });
    expect(visibilityFilterFor(lookup, 'notas', ana, () => null)).toEqual({ uid: 'ana', roots: [], rootCollection: 'clientes' });
    expect(visibilityFilterFor(lookup, 'notas', { uid: 'chefe', permissions: ['clientes.read-all'] }, () => [])).toBeNull();
  });

  it('as raízes vão em lotes do tamanho medido no teto da regra', () => {
    const many = Array.from({ length: VISIBILITY_ROOT_BATCH * 2 + 1 }, (_, index) => `r${index}`);
    expect(visibilityRootBatches(many).map((batch) => batch.length)).toEqual([VISIBILITY_ROOT_BATCH, VISIBILITY_ROOT_BATCH, 1]);
  });
});

describe('visibilityRootStamp — o carimbo sai do próprio registro', () => {
  it('a referência à raiz vira o carimbo; sem ela, a recusa; a tela que não herda não carimba', () => {
    expect(visibilityRootStamp(NOTAS, { cliente: 'A' })).toEqual({ visibilityRoot: 'A' });
    expect(visibilityRootStamp(NOTAS, { cliente: '' })).toBeNull();
    expect(visibilityRootStamp({ userFields: [], inheritFrom: 'parent' }, { lote: 'x' })).toBeNull();
    expect(visibilityRootStamp(CLIENTES, { cliente: 'A' })).toBeUndefined();
  });
});

describe('memberVisibilityIssues — a herança contra a própria tela', () => {
  const fields = [
    { key: 'cliente', type: 'reference', refEntity: 'clientes' },
    { key: 'clientes', type: 'reference', refEntity: 'clientes', multi: true },
    { key: 'nome', type: 'text' },
  ];
  const codes = (value: unknown, screen = {}) => memberVisibilityIssues(value, fields, screen).map((issue) => issue.code);

  it('aceita o campo de referência simples e o pai declarado', () => {
    expect(codes({ inheritFrom: { field: 'cliente' } })).toEqual([]);
    expect(codes({ inheritFrom: 'parent' }, { parentEntity: 'lotes', parentFieldKey: 'lote' })).toEqual([]);
  });

  it('recusa campos e supervisão junto da herança, a forma errada, e o que não aponta uma raiz só', () => {
    expect(codes({ inheritFrom: { field: 'cliente' }, userFields: ['x'] })).toEqual(['inherit-with-fields']);
    expect(codes({ inheritFrom: 'pai' })).toEqual(['inherit-shape']);
    expect(codes({ inheritFrom: { field: 'falta' } })).toEqual(['inherit-field-unknown']);
    expect(codes({ inheritFrom: { field: 'nome' } })).toEqual(['inherit-field-not-reference']);
    expect(codes({ inheritFrom: { field: 'clientes' } })).toEqual(['inherit-field-multi']);
    expect(codes({ inheritFrom: 'parent' })).toEqual(['inherit-parent-missing']);
  });
});
