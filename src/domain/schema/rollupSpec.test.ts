import { describe, expect, it } from 'vitest';
import {
  declaredRollupSignatures,
  mergeRollupRootGroups,
  patchedRollupsOf,
  readScreenRollups,
  ROLLUP_ROOT_KEY,
  rollupGroupKeys,
  readRollups,
  ROLLUP_MAX_PER_SCREEN,
  rollupFieldInfoOf,
  rollupGroupFilters,
  rollupGroupOf,
  rollupGroupsToRecount,
  rollupIssues,
  rollupSignature,
  screenOwnRollupsOf,
} from './rollupSpec';
import type { RollupFieldInfo, RollupSpec } from './rollupSpec';

const fields: RollupFieldInfo[] = [
  { key: 'company', type: 'reference' },
  { key: 'account', type: 'select' },
  { key: 'period', type: 'text' },
  { key: 'status', type: 'select' },
  { key: 'debit', type: 'currency' },
  { key: 'credit', type: 'number' },
  { key: 'memo', type: 'textarea' },
  { key: 'tags', type: 'select', multi: true },
  { key: 'age', type: 'number', derived: true },
];

const trialBalance: RollupSpec = {
  name: 'by-account-month',
  groupBy: ['company', 'account', 'period'],
  measures: [
    { key: 'debit', op: 'sum', field: 'debit' },
    { key: 'credit', op: 'sum', field: 'credit' },
    { key: 'lines', op: 'count' },
  ],
  where: [{ field: 'status', equals: 'posted' }],
};

const codes = (raw: unknown): string[] => rollupIssues(raw, fields).map((issue) => issue.code);

describe('rollupIssues', () => {
  it('aceita o balancete por conta e mês', () => {
    expect(rollupIssues([trialBalance], fields)).toEqual([]);
  });

  it('ausente não é problema; o que não é lista é', () => {
    expect(rollupIssues(undefined, fields)).toEqual([]);
    expect(rollupIssues(null, fields)).toEqual([]);
    expect(codes({})).toEqual(['not-list']);
  });

  it('recusa nome inválido e nome repetido', () => {
    expect(codes([{ ...trialBalance, name: 'By Account' }])).toContain('name');
    expect(codes([trialBalance, trialBalance])).toContain('name-duplicate');
  });

  it('recusa agrupar por campo inexistente, derivado, de texto longo ou múltiplo', () => {
    expect(codes([{ ...trialBalance, groupBy: ['nope'] }])).toEqual(['field-unknown']);
    expect(codes([{ ...trialBalance, groupBy: ['age'] }])).toEqual(['field-derived']);
    expect(codes([{ ...trialBalance, groupBy: ['memo'] }])).toEqual(['field-type']);
    expect(codes([{ ...trialBalance, groupBy: ['tags'] }])).toEqual(['field-type']);
    expect(codes([{ ...trialBalance, groupBy: [] }])).toEqual(['group-empty']);
    expect(codes([{ ...trialBalance, groupBy: ['account', 'account'] }])).toEqual(['group-duplicate']);
  });

  it('a soma pede campo numérico; a contagem não leva campo', () => {
    expect(codes([{ ...trialBalance, measures: [{ key: 'x', op: 'sum', field: 'account' }] }])).toEqual(['measure-field-type']);
    expect(codes([{ ...trialBalance, measures: [{ key: 'x', op: 'sum' }] }])).toEqual(['measure-field-missing']);
    expect(codes([{ ...trialBalance, measures: [{ key: 'x', op: 'avg', field: 'debit' }] }])).toEqual(['measure-op']);
    expect(codes([{ ...trialBalance, measures: Array.from({ length: 7 }, (_, i) => ({ key: `m${i}`, op: 'count' })) }])).toEqual(['measure-too-many']);
    expect(codes([{ ...trialBalance, measures: [{ key: 'x', op: 'count', field: 'debit' }] }])).toEqual(['measure-count-field']);
    expect(codes([{ ...trialBalance, measures: [{ key: 'x', op: 'max', field: 'debit' }] }])).toEqual(['measure-op']);
  });


  it('a condição compara campo gravado com texto, número ou booleano', () => {
    expect(codes([{ ...trialBalance, where: [{ field: 'status', equals: '' }] }])).toEqual(['where-shape']);
    expect(codes([{ ...trialBalance, where: [{ field: 'status', equals: ['a'] }] }])).toEqual(['where-shape']);
    expect(codes([{ ...trialBalance, where: [{ field: 'age', equals: 3 }] }])).toEqual(['field-derived']);
  });
});

describe('readRollups', () => {
  it('descarta o rollup inteiro quando um campo dele deixou de existir', () => {
    const read = readRollups([trialBalance, { ...trialBalance, name: 'old', groupBy: ['gone'] }], fields);
    expect(read.map((rollup) => rollup.name)).toEqual(['by-account-month']);
  });

  it('normaliza a forma: a contagem perde o campo, o rótulo vazio sai', () => {
    const [rollup] = readRollups([{ ...trialBalance, label: '  ', measures: [{ key: 'n', op: 'count' }] }], fields);
    expect(rollup.label).toBeUndefined();
    expect(rollup.measures).toEqual([{ key: 'n', op: 'count' }]);
  });

  it('lê os campos da tela pela forma do FieldDefinition', () => {
    expect(rollupFieldInfoOf({ key: 'x', type: 'number', logic: { derive: 'today()' } })).toMatchObject({ derived: true });
    expect(rollupFieldInfoOf({ key: 'x', type: 'number', logic: { compute: 'a + b' } })).toMatchObject({ derived: false });
  });
});

describe('rollupSignature', () => {
  it('o rótulo e a ordem das condições não mudam a identidade; a medida muda', () => {
    const base = rollupSignature(trialBalance);
    expect(rollupSignature({ ...trialBalance, label: 'Balancete' })).toBe(base);
    expect(rollupSignature({
      ...trialBalance,
      where: [{ field: 'status', equals: 'posted' }, { field: 'account', equals: '1.1' }],
    })).toBe(rollupSignature({
      ...trialBalance,
      where: [{ field: 'account', equals: '1.1' }, { field: 'status', equals: 'posted' }],
    }));
    expect(rollupSignature({ ...trialBalance, measures: [{ key: 'lines', op: 'count' }] })).not.toBe(base);
    expect(declaredRollupSignatures([trialBalance])).toEqual({ 'by-account-month': base });
  });
});

describe('pertencimento a grupo', () => {
  const line = { company: 'c1', account: '1.1', period: '2026-03', status: 'posted', debit: 100, credit: 0 };

  it('o grupo é o valor cru das chaves, na ordem declarada', () => {
    expect(rollupGroupOf(trialBalance, line)).toEqual(['c1', '1.1', '2026-03']);
    expect(rollupGroupFilters(trialBalance, ['c1', '1.1', '2026-03'])).toEqual([
      { path: 'status', value: 'posted' },
      { path: 'company', value: 'c1' },
      { path: 'account', value: '1.1' },
      { path: 'period', value: '2026-03' },
    ]);
  });

  it('fica fora quem falha na condição ou tem chave vazia', () => {
    expect(rollupGroupOf(trialBalance, { ...line, status: 'draft' })).toBeNull();
    expect(rollupGroupOf(trialBalance, { ...line, period: '' })).toBeNull();
    expect(rollupGroupOf(trialBalance, { ...line, period: null })).toBeNull();
    expect(rollupGroupOf(trialBalance, { company: 'c1', account: '1.1', status: 'posted' })).toBeNull();
  });

  it('criar e excluir recontam o grupo do registro', () => {
    expect(rollupGroupsToRecount(trialBalance, null, line)).toEqual([['c1', '1.1', '2026-03']]);
    expect(rollupGroupsToRecount(trialBalance, line, null)).toEqual([['c1', '1.1', '2026-03']]);
  });

  it('mudar de mês reconta o mês que ele deixou e o mês em que entrou', () => {
    expect(rollupGroupsToRecount(trialBalance, line, { ...line, period: '2026-04' })).toEqual([
      ['c1', '1.1', '2026-03'],
      ['c1', '1.1', '2026-04'],
    ]);
  });

  it('no mesmo grupo, só reconta quando um campo medido muda', () => {
    expect(rollupGroupsToRecount(trialBalance, line, { ...line, memo: 'x' })).toEqual([]);
    expect(rollupGroupsToRecount(trialBalance, line, { ...line, debit: 150 })).toEqual([['c1', '1.1', '2026-03']]);
  });

  it('sair da condição reconta o grupo de onde saiu', () => {
    expect(rollupGroupsToRecount(trialBalance, line, { ...line, status: 'draft' })).toEqual([['c1', '1.1', '2026-03']]);
    expect(rollupGroupsToRecount(trialBalance, { ...line, status: 'draft' }, { ...line, status: 'draft', debit: 9 })).toEqual([]);
  });
});

describe('rollup de complemento (#104)', () => {
  const patched: RollupSpec = { ...trialBalance, name: 'asm-segregation', ownerPluginId: 'com.fiscal.assessment' };

  it('a leitura preserva o dono, e o dono não entra na identidade — trocá-lo não reconta nada', () => {
    const [read] = readRollups([patched], fields);
    expect(read.ownerPluginId).toBe('com.fiscal.assessment');
    expect(rollupSignature(read)).toBe(rollupSignature(trialBalance));
  });

  it('separa os da tela dos de complemento, e tira os de quem regrava', () => {
    const all = [trialBalance, patched, { ...trialBalance, name: 'mine', ownerPluginId: 'com.me' }];
    expect(screenOwnRollupsOf(all).map((rollup) => rollup.name)).toEqual(['by-account-month']);
    expect(patchedRollupsOf(all, 'com.me').map((rollup) => rollup.name)).toEqual(['asm-segregation']);
    expect(patchedRollupsOf(null)).toEqual([]);
  });

  it('o campo fora de vista passa sem veredito quando pedido; o que está à vista continua conferido', () => {
    const raw = [{ ...trialBalance, groupBy: ['cfop', 'memo'] }];
    expect(rollupIssues(raw, fields, 'rollups', { unknownFieldsPass: true }).map((issue) => issue.code)).toEqual(['field-type']);
    expect(codes(raw)).toEqual(['field-unknown', 'field-type']);
  });

  it('os de outros autores contam no teto da tela e tomam o nome', () => {
    const others = [{ name: 'a' }, ...Array.from({ length: ROLLUP_MAX_PER_SCREEN - 2 }, (_, i) => ({ name: `o${i}` }))];
    const issues = rollupIssues([trialBalance, { ...trialBalance, name: 'a' }], fields, 'rollups', { alongside: others });
    expect(issues.map((issue) => issue.code)).toEqual(['too-many', 'name-duplicate']);
    expect(rollupIssues([trialBalance], fields, 'rollups', { alongside: others })).toEqual([]);
  });
});

describe('o teto da tela', () => {
  const many = (n: number): RollupSpec[] => Array.from({ length: n }, (_, i) => ({ ...trialBalance, name: `r${i}` }));

  it('a leitura mantém até o teto, e a validação recusa o que passa dele', () => {
    expect(readRollups(many(ROLLUP_MAX_PER_SCREEN + 2), fields)).toHaveLength(ROLLUP_MAX_PER_SCREEN);
    expect(codes(many(ROLLUP_MAX_PER_SCREEN))).toEqual([]);
    expect(codes(many(ROLLUP_MAX_PER_SCREEN + 1))).toEqual(['too-many']);
  });
});


describe('separação por raiz numa tela que herda (#103)', () => {
  const screenFields = [
    { key: 'company', type: 'reference' },
    { key: 'account', type: 'select' },
    { key: 'period', type: 'text' },
    { key: 'status', type: 'select' },
    { key: 'debit', type: 'currency' },
    { key: 'credit', type: 'number' },
  ] as const;
  const inheriting = { rollups: [trialBalance], fields: [...screenFields], memberVisibility: { inheritFrom: 'parent' } };
  const [byRoot] = readScreenRollups(inheriting);
  const posted = { company: 'c1', account: '1.1', period: '2026-03', status: 'posted', debit: 10, credit: 0 };

  it('só a tela que herda separa — e um byRoot gravado à mão não vale', () => {
    expect(byRoot.byRoot).toBe(true);
    expect(readScreenRollups({ ...inheriting, memberVisibility: { userFields: ['owner'] } })[0].byRoot).toBeUndefined();
    expect(readScreenRollups({ ...inheriting, memberVisibility: undefined })[0].byRoot).toBeUndefined();
    expect(readScreenRollups({ ...inheriting, memberVisibility: null, rollups: [{ ...trialBalance, byRoot: true }] })[0].byRoot)
      .toBeUndefined();
  });

  it('a separação muda a assinatura só onde existe: a tela que passa a herdar reconta uma vez', () => {
    expect(rollupSignature(byRoot)).not.toBe(rollupSignature(trialBalance));
    expect(rollupSignature({ ...byRoot, label: 'x' })).toBe(rollupSignature(byRoot));
  });

  it('a raiz carimbada é a última chave do grupo; sem carimbo, o registro soma no grupo sem raiz', () => {
    expect(rollupGroupOf(byRoot, { ...posted, [ROLLUP_ROOT_KEY]: 'A' })).toEqual(['c1', '1.1', '2026-03', 'A']);
    expect(rollupGroupOf(byRoot, posted)).toEqual(['c1', '1.1', '2026-03', null]);
    expect(rollupGroupOf(byRoot, { ...posted, [ROLLUP_ROOT_KEY]: '' })).toEqual(['c1', '1.1', '2026-03', null]);
    expect(rollupGroupOf(byRoot, { ...posted, status: 'draft', [ROLLUP_ROOT_KEY]: 'A' })).toBeNull();
    expect(rollupGroupKeys(byRoot, ['c1', '1.1', '2026-03', 'A']))
      .toEqual({ company: 'c1', account: '1.1', period: '2026-03', [ROLLUP_ROOT_KEY]: 'A' });
    expect(rollupGroupKeys(trialBalance, ['c1', '1.1', '2026-03'])).toEqual({ company: 'c1', account: '1.1', period: '2026-03' });
  });

  it('trocar o carimbo tira o registro do grupo de uma raiz e o põe no da outra', () => {
    expect(rollupGroupsToRecount(byRoot, { ...posted, [ROLLUP_ROOT_KEY]: 'A' }, { ...posted, [ROLLUP_ROOT_KEY]: 'B' }))
      .toEqual([['c1', '1.1', '2026-03', 'A'], ['c1', '1.1', '2026-03', 'B']]);
    expect(rollupGroupsToRecount(trialBalance, { ...posted, [ROLLUP_ROOT_KEY]: 'A' }, { ...posted, [ROLLUP_ROOT_KEY]: 'B' }))
      .toEqual([]);
  });

  it('o relatório junta as raízes num grupo por valor das chaves declaradas, sem a raiz na linha', () => {
    const byMonth = { ...byRoot, groupBy: ['period'] };
    const merged = mergeRollupRootGroups(byMonth, [
      { id: 'g1', keys: { period: '2026-03', [ROLLUP_ROOT_KEY]: 'A' }, values: { debit: 10.1, lines: 1 } },
      { id: 'g2', keys: { period: '2026-03', [ROLLUP_ROOT_KEY]: 'B' }, values: { debit: 0.2, lines: 2 } },
      { id: 'g3', keys: { period: '2026-04', [ROLLUP_ROOT_KEY]: null }, values: { debit: 5, lines: 1 } },
    ]);
    expect(merged).toEqual([
      { id: 'g1', keys: { period: '2026-03' }, values: { debit: 10.3, lines: 3 } },
      { id: 'g3', keys: { period: '2026-04' }, values: { debit: 5, lines: 1 } },
    ]);
  });

  it('o rollup que não separa passa intacto', () => {
    const groups = [{ id: 'g1', keys: { period: '2026-03' }, values: { debit: 1 } }];
    expect(mergeRollupRootGroups(trialBalance, groups)).toEqual(groups);
  });
});
