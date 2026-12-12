import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../entities/entitySchemas';
import { createSchemaContext } from '../screenEntity';
import type { SchemaScreen } from '../screenEntity';
import type { RollupSpec } from '../rollupSpec';
import { aggregateReportRows, drillReportRows } from './aggregateRows';
import { deriveReportRequires, reportCapabilitySeverity, REPORT_CAPABILITIES } from './reportCapabilities';
import { reportAccessPermissions } from './reportSnapshot';
import { REPORT_ROLLUP_DATASET_KIND, REPORT_SPEC_VERSION } from './reportSpec';
import type { ReportDimension, ReportSpec } from './reportSpec';
import {
  buildReportTree,
  REPORT_TREE_DIRECT_LABEL,
  reportAncestors,
  reportSubtree,
  reportTreeDimension,
  reportTreePermissions,
  reportTreeSource,
} from './reportTree';
import type { ReportTree } from './reportTree';
import { validateReportSpec, validateReportSpecShape } from './validateReportSpec';

const field = (key: string, type: FieldDefinition['type'], extra: Partial<FieldDefinition> = {}): FieldDefinition => ({
  key, label: `@acme/${key}`, type, required: false, order: 0, origin: 'design', ...extra,
});

/** Um plano de contas: a conta aponta para a conta-mãe, na mesma tela. */
const accounts: SchemaScreen = {
  id: 'accounts',
  titleSingular: 'Account',
  titlePlural: 'Accounts',
  titleFieldKey: 'name',
  fields: [
    field('name', 'text'),
    field('parent', 'reference', { refEntity: 'accounts' }),
    field('owner', 'reference', { refEntity: 'members' }),
  ],
};

const byAccount: RollupSpec = {
  name: 'by-account',
  groupBy: ['account'],
  measures: [{ key: 'amount', op: 'sum', field: 'amount' }],
};

const lines: SchemaScreen = {
  id: 'lines',
  titleSingular: 'Line',
  titlePlural: 'Lines',
  titleFieldKey: 'memo',
  fields: [
    field('memo', 'text'),
    field('account', 'reference', { refEntity: 'accounts' }),
    field('amount', 'currency'),
  ],
  rollups: [byAccount],
};

const ctx = createSchemaContext([accounts, lines]);

const treeDimension = (extra: Partial<ReportDimension> = {}): ReportDimension => ({
  key: 'account', label: 'Account', path: 'account', tree: { parentField: 'parent' }, ...extra,
});

const treeSpec = (dimension: ReportDimension = treeDimension(), overrides: Partial<ReportSpec> = {}): ReportSpec => ({
  v: REPORT_SPEC_VERSION,
  dataset: {
    table: 'lines',
    dimensions: [dimension, { key: 'memo', label: 'Memo', path: 'memo' }],
    measures: [
      { key: 'total', label: 'Total', op: 'sum', path: 'amount' },
      { key: 'biggest', label: 'Biggest', op: 'max', path: 'amount' },
    ],
  },
  shape: { kind: 'summary', groupBy: [{ dimension: 'account' }], values: ['total', 'biggest'] },
  ...overrides,
});

/**
 * Ativo (a) → Circulante (b) → Caixa (c) e Bancos (d); Passivo (e) sem lançamento. O Circulante tem lançamento
 * PRÓPRIO, que vira a linha "direto".
 */
const nodes = [
  { id: 'a', parent: null, title: 'Assets' },
  { id: 'b', parent: 'a', title: 'Current' },
  { id: 'c', parent: 'b', title: 'Cash' },
  { id: 'd', parent: 'b', title: 'Banks' },
  { id: 'e', parent: null, title: 'Liabilities' },
];

const built = buildReportTree(nodes);
if (!built.ok) throw new Error('a árvore do teste deveria montar');
const tree: ReportTree = built.tree;

const rows: Record<string, unknown>[] = [
  { id: '1', account: { id: 'c', name: 'Cash' }, amount: 100, memo: 'x' },
  { id: '2', account: { id: 'c', name: 'Cash' }, amount: 50, memo: 'y' },
  { id: '3', account: { id: 'd', name: 'Banks' }, amount: 300, memo: 'x' },
  { id: '4', account: { id: 'b', name: 'Current' }, amount: 7, memo: 'y' },
  { id: '5', account: { id: 'gone' }, amount: 11, memo: 'x' },
];

const lineOf = (result: ReturnType<typeof aggregateReportRows>) =>
  result.rows.map((row) => {
    const key = row.keys[row.keys.length - 1];
    return `${'  '.repeat(row.level ?? 0)}${key.direct ? 'direct' : key.label ?? key.key}=${row.values.total}${row.subtotal ? ' (sub)' : ''}`;
  });

const idsOf = (records: Record<string, unknown>[]): string[] => records.map((record) => String(record.id)).sort();

describe('buildReportTree', () => {
  it('monta pais e filhos, e o pai que não está na árvore vira raiz', () => {
    const result = buildReportTree([...nodes, { id: 'z', parent: 'missing', title: 'Orphan' }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tree.children.get(null)).toEqual(['a', 'e', 'z']);
    expect([...reportSubtree(result.tree, 'a')].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(reportAncestors(result.tree, 'c')).toEqual(['b', 'a']);
  });

  it('recusa o ciclo, inclusive o nó que é pai de si mesmo, dizendo onde ele dá volta', () => {
    const loop = buildReportTree([{ id: 'a', parent: 'b', title: 'A' }, { id: 'b', parent: 'a', title: 'B' }]);
    expect(loop).toMatchObject({ ok: false });
    expect(buildReportTree([{ id: 'a', parent: 'a', title: 'Self' }])).toEqual({ ok: false, cycle: 'Self' });
  });
});

describe('aggregateReportRows — a dimensão em árvore', () => {
  it('cada nó soma a subárvore, em ordem de árvore, com o "direto" e o nó apagado como raiz', () => {
    const result = aggregateReportRows({ spec: treeSpec(), rows, trees: { account: tree } });
    expect(lineOf(result)).toEqual([
      'Assets=457 (sub)',
      '  Current=457 (sub)',
      '    direct=7',
      '    Banks=300',
      '    Cash=150',
      'gone=11',
    ]);
    // O total geral é sobre as linhas, e não soma a soma dos ramos.
    expect(result.totals?.values.total).toBe(468);
    const direct = result.rows.find((row) => row.keys[0].direct);
    expect(direct?.keys[0].label).toBe(REPORT_TREE_DIRECT_LABEL);
  });

  it('uma medida que não é soma vale sobre a subárvore, e não sobre os totais dos filhos', () => {
    const result = aggregateReportRows({ spec: treeSpec(), rows, trees: { account: tree } });
    const assets = result.rows.find((row) => row.keys[0].key === 'a');
    expect(assets?.values.biggest).toBe(300);
  });

  it('showEmpty mostra o nó sem lançamento', () => {
    const spec = treeSpec(treeDimension({ tree: { parentField: 'parent', showEmpty: true } }));
    const result = aggregateReportRows({ spec, rows, trees: { account: tree } });
    expect(lineOf(result)).toContain('Liabilities=0');
    expect(lineOf(aggregateReportRows({ spec: treeSpec(), rows, trees: { account: tree } }))).not.toContain('Liabilities=0');
  });

  it('ordena os irmãos pela medida, quando a dimensão pede', () => {
    const desc = aggregateReportRows({ spec: treeSpec(treeDimension({ sort: { by: 'total', dir: 'desc' } })), rows, trees: { account: tree } });
    expect(lineOf(desc).slice(2, 5)).toEqual(['    direct=7', '    Banks=300', '    Cash=150']);
    const asc = aggregateReportRows({ spec: treeSpec(treeDimension({ sort: { by: 'total', dir: 'asc' } })), rows, trees: { account: tree } });
    expect(lineOf(asc).slice(3, 5)).toEqual(['    Cash=150', '    Banks=300']);
  });

  it('abaixo de um nível comum, a árvore se repete sob cada grupo de cima', () => {
    const spec = treeSpec(treeDimension(), {
      shape: { kind: 'summary', groupBy: [{ dimension: 'memo', subtotal: true }, { dimension: 'account' }], values: ['total'] },
    });
    const result = aggregateReportRows({ spec, rows, trees: { account: tree } });
    const underX = result.rows.filter((row) => row.keys[0].key === 'x' && row.keys.length === 2);
    expect(underX.map((row) => `${row.keys[1].key}:${row.level}`)).toEqual(['a:1', 'b:2', 'd:3', 'c:3', 'gone:1']);
  });

  it('sem a árvore lida, agrupa pela folha como antes', () => {
    const result = aggregateReportRows({ spec: treeSpec(), rows });
    expect(result.rows.map((row) => row.keys[0].key).sort()).toEqual(['b', 'c', 'd', 'gone']);
  });

  it('o teto de grupos corta a árvore e avisa', () => {
    const result = aggregateReportRows({ spec: treeSpec(), rows, trees: { account: tree }, limits: { maxGroups: 2 } });
    expect(result.rows).toHaveLength(2);
    expect(result.completeGroups).toBe(false);
  });

  it('o detalhe do nó traz a subárvore; o do "direto", só o que aponta para ele', () => {
    const spec = treeSpec();
    const node = drillReportRows({ spec, rows, trees: { account: tree }, target: { keys: [{ dimension: 'account', key: 'b' }] } });
    expect(idsOf(node.records)).toEqual(['1', '2', '3', '4']);
    const direct = drillReportRows({ spec, rows, trees: { account: tree }, target: { keys: [{ dimension: 'account', key: 'b', direct: true }] } });
    expect(idsOf(direct.records)).toEqual(['4']);
  });
});

describe('validação da dimensão em árvore', () => {
  it('aceita a referência crua no último nível de um resumo', () => {
    const issues = validateReportSpec(treeSpec(), { schema: ctx }).filter((issue) => issue.severity !== 'warning');
    expect(issues).toEqual([]);
    expect(reportTreeDimension(treeSpec())?.key).toBe('account');
  });

  it('recusa o parentField que não é referência da tela a ela mesma', () => {
    const issues = validateReportSpec(treeSpec(treeDimension({ tree: { parentField: 'owner' } })), { schema: ctx });
    expect(issues).toContainEqual(expect.objectContaining({ error: '@core.reports/dimension.tree.parent' }));
  });

  it('recusa a árvore com faixa, corte, limite ou "Outros"', () => {
    const issues = validateReportSpecShape(treeSpec(treeDimension({ limit: 3 })));
    expect(issues).toContainEqual(expect.objectContaining({ error: '@core.reports/dimension.tree.plain' }));
  });

  it('recusa a árvore fora do último nível do resumo — nível de cima, matriz', () => {
    const above = treeSpec(treeDimension(), {
      shape: { kind: 'summary', groupBy: [{ dimension: 'account' }, { dimension: 'memo' }], values: ['total'] },
    });
    const matrix = treeSpec(treeDimension(), {
      shape: { kind: 'matrix', rows: [{ dimension: 'memo' }], columns: [{ dimension: 'account' }], values: ['total'] },
    });
    for (const spec of [above, matrix]) {
      expect(validateReportSpecShape(spec)).toContainEqual(expect.objectContaining({ error: '@core.reports/dimension.tree.shape' }));
    }
  });

  it('o token dimension.tree é conhecido e, num kernel que não o tem, só avisa', () => {
    expect(deriveReportRequires(treeSpec())).toContain('dimension.tree');
    expect(REPORT_CAPABILITIES).toContain('dimension.tree');
    expect(reportCapabilitySeverity('dimension.tree')).toBe('warning');
  });
});

describe('permissões e fonte da árvore', () => {
  it('a fonte é a tela apontada, com o campo-pai e o título dela', () => {
    expect(reportTreeSource(ctx, { kind: 'entity', entityKey: 'lines', hasOld: false }, treeDimension()))
      .toEqual({ collection: 'accounts', parentField: 'parent', titleField: 'name' });
  });

  it('ler a árvore pede a leitura dos nós e, onde a tela restringe por pessoa, a supervisão', () => {
    const restricted = createSchemaContext([{ ...accounts, memberVisibility: { userFields: ['owner'] } }, lines]);
    const asked = reportTreePermissions(treeSpec(), restricted);
    expect(asked[0]).toBe('accounts.read');
    expect(asked).toHaveLength(2);
    expect(reportAccessPermissions(treeSpec(), restricted, null)).toEqual(expect.arrayContaining(asked));
  });

  it('a tela de nós que herda de uma raiz não pede a supervisão: a árvore é lida pelas raízes do leitor (#138)', () => {
    const companies: SchemaScreen = {
      id: 'companies', titleSingular: 'Company', titlePlural: 'Companies', titleFieldKey: 'name',
      fields: [field('name', 'text'), field('owner', 'reference', { refEntity: 'members' })],
      memberVisibility: { userFields: ['owner'] },
    };
    const inheriting = createSchemaContext([
      companies,
      {
        ...accounts,
        fields: [...accounts.fields, field('company', 'reference', { refEntity: 'companies' })],
        memberVisibility: { userFields: [], inheritFrom: { field: 'company' }, rootField: 'company', rootCollection: 'companies' },
      },
      lines,
    ]);
    expect(reportTreePermissions(treeSpec(), inheriting)).toEqual(['accounts.read']);
  });

  it('o relatório de rollup também abre a árvore pela chave do grupo', () => {
    const spec = treeSpec(treeDimension(), {
      dataset: {
        kind: REPORT_ROLLUP_DATASET_KIND,
        table: 'lines',
        rollup: 'by-account',
        dimensions: [treeDimension()],
        measures: [{ key: 'amount', label: 'Amount', op: 'sum', path: 'amount' }],
      },
      shape: { kind: 'summary', groupBy: [{ dimension: 'account' }], values: ['amount'] },
    });
    expect(reportTreePermissions(spec, ctx)).toEqual(['accounts.read']);
  });
});
