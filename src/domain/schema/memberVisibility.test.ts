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
  deriveVisibilityRoot,
  crossRootReference,
  containerCollectionOf,
  directContainerField,
  narrowReaderToContainer,
  narrowFilterToRoot,
  recordRootScope,
  formRootScope,
  resolveVisibilityChains,
  sameRootReferences,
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
    expect(resolveVisibilityRoot({ inheritFrom: 'parent' }, { fields: [...fields, { key: 'lote', type: 'reference', refEntity: 'lotes' }], parentEntity: 'lotes', parentFieldKey: 'lote' }))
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

describe('deriveVisibilityRoot — o carimbo sai do próprio registro', () => {
  const noSource = async () => { throw new Error('não deveria ler a fonte'); };
  it('a referência à raiz vira o carimbo; sem ela, a recusa; a tela que não herda não carimba', async () => {
    expect(await deriveVisibilityRoot(NOTAS, { cliente: 'A' }, noSource)).toBe('A');
    expect(await deriveVisibilityRoot(NOTAS, { cliente: '' }, noSource)).toBeNull();
    expect(await deriveVisibilityRoot({ userFields: [], inheritFrom: 'parent' }, { lote: 'x' }, noSource)).toBeNull();
    expect(await deriveVisibilityRoot(CLIENTES, { cliente: 'A' }, noSource)).toBeUndefined();
  });

  it('na cadeia, copia o carimbo da fonte imediata; fonte sem carimbo recusa', async () => {
    const LANCAMENTOS: MemberVisibilitySpec = { userFields: [], inheritFrom: 'parent', rootField: 'lote', rootCollection: 'empresas', viaCollection: 'lotes' };
    const sources: Record<string, string | null> = { L1: 'E1', L2: null };
    const load = async (collection: string, id: string) => (collection === 'lotes' ? sources[id] ?? null : null);
    expect(await deriveVisibilityRoot(LANCAMENTOS, { lote: 'L1' }, load)).toBe('E1');
    expect(await deriveVisibilityRoot(LANCAMENTOS, { lote: 'L2' }, load)).toBeNull();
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

// ─── As cadeias e a mesma raiz (#71) ─────────────────────────────────────────────────────────────

describe('resolveVisibilityChains — a cadeia seguida até a raiz última', () => {
  const ref = (key: string, refEntity: string) => ({ key, type: 'reference', refEntity });
  const named: MemberVisibilitySpec = { userFields: ['responsavel'] };
  const inherits = (inheritFrom: MemberVisibilitySpec['inheritFrom']): MemberVisibilitySpec => ({ userFields: [], inheritFrom });
  const chain = (extra: { collection: string; spec: MemberVisibilitySpec | null; fields: { key: string; type: string; refEntity: string }[]; parentFieldKey?: string }[]) =>
    resolveVisibilityChains(extra.map((screen) => ({ ...screen, parentFieldKey: screen.parentFieldKey ?? null })));

  it('o salto direto não tem fonte intermediária; a cadeia guarda a fonte imediata e a raiz última', () => {
    const resolved = chain([
      { collection: 'empresas', spec: named, fields: [] },
      { collection: 'lotes', spec: inherits({ field: 'empresa' }), fields: [ref('empresa', 'empresas')] },
      { collection: 'lancamentos', spec: inherits('parent'), fields: [ref('lote', 'lotes')], parentFieldKey: 'lote' },
      { collection: 'rateios', spec: inherits({ field: 'lancamento' }), fields: [ref('lancamento', 'lancamentos')] },
    ]);
    expect(resolved.get('lotes')).toEqual({ rootField: 'empresa', rootCollection: 'empresas' });
    expect(resolved.get('lancamentos')).toEqual({ rootField: 'lote', rootCollection: 'empresas', viaCollection: 'lotes' });
    expect(resolved.get('rateios')).toEqual({ rootField: 'lancamento', rootCollection: 'empresas', viaCollection: 'lancamentos' });
    expect(resolved.has('empresas')).toBe(false);
  });

  it('ciclo e cadeia funda demais não resolvem', () => {
    expect(chain([
      { collection: 'a', spec: inherits({ field: 'b' }), fields: [ref('b', 'b')] },
      { collection: 'b', spec: inherits({ field: 'a' }), fields: [ref('a', 'a')] },
    ]).get('a')).toBeNull();
    expect(chain([
      { collection: 'r', spec: named, fields: [] },
      { collection: 'n1', spec: inherits({ field: 'r' }), fields: [ref('r', 'r')] },
      { collection: 'n2', spec: inherits({ field: 'n1' }), fields: [ref('n1', 'n1')] },
      { collection: 'n3', spec: inherits({ field: 'n2' }), fields: [ref('n2', 'n2')] },
      { collection: 'n4', spec: inherits({ field: 'n3' }), fields: [ref('n3', 'n3')] },
    ]).get('n4')).toBeNull();
  });
});

describe('a integridade de mesma raiz', () => {
  const NOTAS2: MemberVisibilitySpec = { userFields: [], inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' };
  const CENTROS: MemberVisibilitySpec = { userFields: [], inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' };
  const lookup2: MemberVisibilityLookup = (collection) => ({ notas: NOTAS2, centros: CENTROS, clientes: CLIENTES } as Record<string, MemberVisibilitySpec>)[collection] ?? null;
  const fields = [
    { key: 'cliente', type: 'reference', refEntity: 'clientes' },
    { key: 'centro', type: 'reference', refEntity: 'centros' },
    { key: 'outroCliente', type: 'reference', refEntity: 'clientes' },
    { key: 'vendedor', type: 'reference', refEntity: 'members' },
  ];

  it('confere só a referência a outra coleção da MESMA raiz — não a fonte, nem a própria raiz', () => {
    expect(sameRootReferences(lookup2, 'notas', fields)).toEqual([{ field: 'centro', collection: 'centros' }]);
  });

  it('acusa o campo que aponta outra raiz, ou um registro que não se lê; só os campos tocados', async () => {
    const roots: Record<string, string | null> = { c1: 'A', c2: 'B' };
    const load = async (_collection: string, ids: readonly string[]) => new Map(ids.map((id) => [id, roots[id] ?? null] as const));
    const refs = sameRootReferences(lookup2, 'notas', fields);
    expect(await crossRootReference(refs, { centro: 'c1' }, 'A', load)).toBeNull();
    expect(await crossRootReference(refs, { centro: 'c2' }, 'A', load)).toBe('centro');
    expect(await crossRootReference(refs, { centro: 'sumido' }, 'A', load)).toBe('centro');
    expect(await crossRootReference(refs, { nome: 'x' }, 'A', load)).toBeNull();
  });

  // #105: a conta-mãe da empresa B era aceita na conta da empresa A — a autorreferência saía da conferência.
  it('confere a referência à PRÓPRIA coleção, e deixa de fora só o registro que aponta para si', async () => {
    const own = [...fields, { key: 'notaMae', type: 'reference', refEntity: 'notas' }];
    const refs = sameRootReferences(lookup2, 'notas', own);
    expect(refs).toEqual([{ field: 'centro', collection: 'centros' }, { field: 'notaMae', collection: 'notas' }]);
    const roots: Record<string, string | null> = { n1: 'A', n2: 'B', eu: 'B' };
    const load = async (_collection: string, ids: readonly string[]) => new Map(ids.map((id) => [id, roots[id] ?? null] as const));
    expect(await crossRootReference(refs, { notaMae: 'n1' }, 'A', load)).toBeNull();
    expect(await crossRootReference(refs, { notaMae: 'n2' }, 'A', load)).toBe('notaMae');
    // Mudando de empresa, o carimbo lido do próprio registro é o de antes: ele não conta contra a gravação.
    expect(await crossRootReference(refs, { notaMae: 'eu' }, 'A', load, { collection: 'notas', id: 'eu' })).toBeNull();
    expect(await crossRootReference(refs, { notaMae: ['eu', 'n2'] }, 'A', load, { collection: 'notas', id: 'eu' })).toBe('notaMae');
    // O id coincidente em OUTRA coleção não é o próprio registro.
    expect(await crossRootReference(refs, { centro: 'eu' }, 'A', load, { collection: 'notas', id: 'eu' })).toBe('centro');
  });
});

// ─── O container de trabalho (#74) ───────────────────────────────────────────────────────────────

describe('o container de trabalho e o teto de containers', () => {
  const EMPRESAS: MemberVisibilitySpec = { userFields: ['responsavel'], container: true };
  const LANC: MemberVisibilitySpec = { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' };
  const look: MemberVisibilityLookup = (collection) => ({ empresas: EMPRESAS, lancamentos: LANC } as Record<string, MemberVisibilitySpec>)[collection] ?? null;
  const empresas: Record<string, Record<string, unknown>> = { E1: { responsavel: 'ana' }, E2: { responsavel: 'ana' } };
  const load = async (_c: string, ids: readonly string[]) => new Map(ids.map((id) => [id, empresas[id] ?? null] as const));

  it('a coleção de container é a declarada — e só a que nomeia', () => {
    expect(containerCollectionOf([['empresas', EMPRESAS], ['lancamentos', LANC]])).toBe('empresas');
    expect(containerCollectionOf([['lancamentos', { ...LANC, container: true }]])).toBeNull();
    expect(containerCollectionOf([['x', CLIENTES]])).toBeNull();
    expect(readMemberVisibility({ userFields: ['r'], container: true })).toEqual({ userFields: ['r'], container: true });
  });

  it('o teto estreita os registros que herdam do container, e a supervisão não o supera', async () => {
    const ana = { uid: 'ana', permissions: ['lancamentos.read'], containers: ['E1'] };
    expect(await readerSeesRecords(look, 'lancamentos', ana, [{ visibilityRoot: 'E1' }, { visibilityRoot: 'E2' }], load)).toEqual([true, false]);
    const chefe = { uid: 'chefe', permissions: ['empresas.read-all'], containers: ['E1'] };
    expect(await readerSeesRecords(look, 'lancamentos', chefe, [{ visibilityRoot: 'E1' }, { visibilityRoot: 'E2' }], load)).toEqual([true, false]);
    expect(readerSeesWholeCollection(look, 'lancamentos', chefe)).toBe(false);
  });

  it('na própria tela de container, o teto é pelo id do registro — sem o id, fecha', async () => {
    const ana = { uid: 'ana', permissions: [], containers: ['E1'] };
    expect(await readerSeesRecords(look, 'empresas', ana, [empresas.E1, empresas.E2], load, ['E1', 'E2'])).toEqual([true, false]);
    expect(await readerSeesRecords(look, 'empresas', ana, [empresas.E1], load)).toEqual([false]);
  });

  it('estreitar a um container respeita o teto que o leitor já tem', () => {
    expect(narrowReaderToContainer({ uid: 'a', permissions: [] }, 'E2')).toEqual({ uid: 'a', permissions: [], containers: ['E2'] });
    expect(narrowReaderToContainer({ uid: 'a', permissions: [], containers: ['E1'] }, 'E2')).toBeNull();
  });

  // #75: o registro de E2 aberto com o container E1 escolhido oferecia as opções de E1.
  it('o filtro vai à raiz do registro aberto só quando o container a deixou de fora', () => {
    const working = { uid: 'ana', roots: ['E1'], rootCollection: 'empresas' };
    expect(narrowFilterToRoot(working, { collection: 'empresas', id: 'E2' })).toEqual({ uid: 'ana', roots: ['E2'], rootCollection: 'empresas' });
    expect(narrowFilterToRoot(working, { collection: 'empresas', id: 'E1' })).toBe(working);
    const carteira = { uid: 'ana', roots: ['E1', 'E2'], rootCollection: 'empresas' };
    expect(narrowFilterToRoot(carteira, { collection: 'empresas', id: 'E2' })).toBe(carteira);
    expect(narrowFilterToRoot(working, { collection: 'clientes', id: 'C1' })).toBe(working);
    expect(narrowFilterToRoot(null, { collection: 'empresas', id: 'E2' })).toBeNull();
    expect(narrowFilterToRoot(working, null)).toBe(working);
  });

  it('a raiz de um registro gravado: ele mesmo na tela raiz, o carimbo na que herda', () => {
    expect(recordRootScope(look, 'empresas', { id: 'E2' })).toEqual({ collection: 'empresas', id: 'E2' });
    expect(recordRootScope(look, 'lancamentos', { id: 'l1', visibilityRoot: 'E2' } as { id: string })).toEqual({ collection: 'empresas', id: 'E2' });
    expect(recordRootScope(look, 'lancamentos', { id: 'l1' })).toBeNull();
    expect(recordRootScope(look, 'lancamentos', null)).toBeNull();
  });

  it('a raiz do formulário sai do valor em edição — direto, ou pela fonte da cadeia', () => {
    const LINHAS: MemberVisibilitySpec = { userFields: [], inheritFrom: { field: 'lancamento' }, rootField: 'lancamento', rootCollection: 'empresas', viaCollection: 'lancamentos' };
    const chain: MemberVisibilityLookup = (collection) => (collection === 'linhas' ? LINHAS : look(collection));
    const sourceRootOf = (collection: string, id: string) => (collection === 'lancamentos' && id === 'l1' ? 'E2' : null);
    expect(formRootScope(chain, 'lancamentos', { empresa: 'E2' }, sourceRootOf)).toEqual({ collection: 'empresas', id: 'E2' });
    expect(formRootScope(chain, 'linhas', { lancamento: 'l1' }, sourceRootOf)).toEqual({ collection: 'empresas', id: 'E2' });
    expect(formRootScope(chain, 'linhas', { lancamento: 'sumido' }, sourceRootOf)).toBeNull();
    expect(formRootScope(chain, 'lancamentos', { empresa: '' }, sourceRootOf)).toBeNull();
    expect(formRootScope(chain, 'empresas', {}, sourceRootOf)).toBeNull();
  });

  it('o container que herda é recusado', () => {
    expect(memberVisibilityIssues({ inheritFrom: { field: 'cliente' }, container: true }, [{ key: 'cliente', type: 'reference', refEntity: 'clientes' }]).map((issue) => issue.code))
      .toContain('container-inherits');
  });
});

describe('directContainerField — o campo que aponta DIRETO o container (#74, #119)', () => {
  const herda = (via?: string) => readMemberVisibility({
    rootField: 'empresa', rootCollection: 'empresas', ...(via ? { viaCollection: via } : {}),
  });

  it('a tela que herda direto da tela de container responde pelo campo da herança', () => {
    expect(directContainerField(herda(), 'empresas')).toBe('empresa');
  });

  it('na cadeia, sem escritório com container, ou com outra raiz, não há campo', () => {
    expect(directContainerField(herda('lotes'), 'empresas')).toBeNull();
    expect(directContainerField(herda(), null)).toBeNull();
    expect(directContainerField(herda(), 'clientes')).toBeNull();
    expect(directContainerField(readMemberVisibility({ userFields: ['emissor'] }), 'empresas')).toBeNull();
    expect(directContainerField(null, 'empresas')).toBeNull();
  });
});
