import { describe, expect, it } from 'vitest';
import { describeScreen } from './describeScreen';
import type { AgentSession } from './authenticateAgent';
import { createSchemaContext } from '../../domain/schema/screenEntity';
import type { SchemaScreen } from '../../domain/schema/screenEntity';

const session: AgentSession = {
  tenantId: 't1',
  userId: 'u1',
  grantId: 'g1',
  grantName: 'Claude',
  permissions: ['comunicacoes.read', 'comunicacoes.create'],
  ceiling: ['comunicacoes.read', 'comunicacoes.create'],
  expiresAt: null,
  lastUsedAt: null,
  containers: [],
};

describe('describeScreen — o campo numerado pelo sistema', () => {
  it('chega ao agente como somente leitura, e o código sorteado continua gravável', () => {
    const ctx = createSchemaContext([{
      id: 'comunicacoes',
      titleSingular: 'Comunicação',
      titleFieldKey: 'assunto',
      fields: [
        { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin' },
        {
          key: 'protocolo', label: 'Protocolo', type: 'text', required: false, order: 1, origin: 'plugin',
          autoValue: { pattern: 'YYYY/000000', sequence: { resetBy: 'year' } },
        },
        {
          key: 'codigo', label: 'Código', type: 'text', required: false, order: 2, origin: 'plugin',
          autoValue: { pattern: 'AA0000' },
        },
      ],
    }]);
    const fields = describeScreen(ctx, { locale: 'en', messages: {} }, session, 'comunicacoes')?.fields ?? [];
    const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
    expect(byKey.protocolo.readOnly).toBe(true);
    expect(byKey.codigo.readOnly).toBeUndefined();
    expect(byKey.assunto.readOnly).toBeUndefined();
  });
});

describe('describeScreen — os campos que a busca por texto alcança (#151)', () => {
  const screenWith = (fields: SchemaScreen['fields']) => createSchemaContext([
    { id: 'comunicacoes', titleSingular: 'Comunicação', titleFieldKey: 'assunto', fields },
  ]);
  const describeIt = (fields: SchemaScreen['fields']) =>
    describeScreen(screenWith(fields), { locale: 'en', messages: {} }, session, 'comunicacoes');

  it('lista o título e os pesquisáveis, e não os demais', () => {
    expect(describeIt([
      { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin' },
      { key: 'remetente', label: 'Remetente', type: 'text', required: false, order: 1, origin: 'plugin', searchable: true },
      { key: 'nota', label: 'Nota', type: 'text', required: false, order: 2, origin: 'plugin' },
    ])?.textSearchFields).toEqual(['assunto', 'remetente']);
  });

  it('a tela sem nada pesquisável não promete a busca', () => {
    expect(describeIt([
      { key: 'valor', label: 'Valor', type: 'number', required: false, order: 0, origin: 'plugin' },
    ])).not.toHaveProperty('textSearchFields');
  });
});

describe('describeScreen — o campo fora do formulário (#12)', () => {
  it('diz ao agente que ninguém o digita, sem torná-lo somente leitura', () => {
    const ctx = createSchemaContext([{
      id: 'comunicacoes',
      titleSingular: 'Comunicação',
      titleFieldKey: 'assunto',
      fields: [
        { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin', visibleIn: ['form', 'card'] },
        { key: 'codigo', label: 'Código', type: 'text', required: false, order: 1, origin: 'plugin', visibleIn: ['card'] },
        { key: 'legado', label: 'Legado', type: 'text', required: false, order: 2, origin: 'plugin', hiddenInForm: true },
      ],
    }]);
    const fields = describeScreen(ctx, { locale: 'en', messages: {} }, session, 'comunicacoes')?.fields ?? [];
    const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
    expect(byKey.codigo.notInForm).toBe(true);
    expect(byKey.codigo.readOnly).toBeUndefined();
    expect(byKey.legado.notInForm).toBe(true);
    expect(byKey.assunto.notInForm).toBeUndefined();
  });
});

describe('describeScreen — o padrão anunciado é o que a criação grava (#81)', () => {
  it('anuncia só o padrão que a criação semeia, e o tira do vazio e do campo aninhado', () => {
    const ctx = createSchemaContext([{
      id: 'comunicacoes',
      titleSingular: 'Comunicação',
      titleFieldKey: 'assunto',
      fields: [
        { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin', defaultValue: 'Sem assunto' },
        { key: 'etiquetas', label: 'Etiquetas', type: 'select', multi: true, required: false, order: 1, origin: 'plugin', defaultValue: ['nova'] },
        { key: 'ref', label: 'Referência', type: 'text', required: false, order: 2, origin: 'plugin', defaultValue: '' },
        { key: 'lista', label: 'Lista', type: 'select', multi: true, required: false, order: 3, origin: 'plugin', defaultValue: [] },
        { key: 'endereco.pais', label: 'País', type: 'text', required: false, order: 4, origin: 'plugin', defaultValue: 'BR' },
      ],
    }]);
    const fields = describeScreen(ctx, { locale: 'en', messages: {} }, session, 'comunicacoes')?.fields ?? [];
    const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
    expect(byKey.assunto.default).toBe('Sem assunto');
    expect(byKey.etiquetas.default).toEqual(['nova']);
    expect(byKey.ref).not.toHaveProperty('default');
    expect(byKey.lista).not.toHaveProperty('default');
    expect(byKey['endereco.pais']).toBeDefined();
    expect(byKey['endereco.pais']).not.toHaveProperty('default');
  });
});

describe('describeScreen — a visibilidade herdada (#73)', () => {
  const screens: SchemaScreen[] = [
    { id: 'clientes', titleSingular: 'Cliente', titleFieldKey: 'nome', fields: [], memberVisibility: { userFields: ['responsavel'] } },
    {
      id: 'notas', titleSingular: 'Nota', titleFieldKey: 'numero',
      fields: [{ key: 'cliente', label: 'Cliente', type: 'reference', refEntity: 'clientes', required: true, order: 0, origin: 'plugin' }],
      memberVisibility: { userFields: [], inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' },
    },
  ];
  const ctx = createSchemaContext(screens);

  it('diz de onde a tela herda, e que a supervisão é a da raiz', () => {
    expect(describeScreen(ctx, { locale: 'en', messages: {} }, session, 'notas')?.memberVisibility).toEqual({
      userFields: [], inheritsFrom: { field: 'cliente', collection: 'clientes' }, seesAll: false,
    });
    expect(describeScreen(ctx, { locale: 'en', messages: {} }, { ...session, permissions: ['notas.read', 'clientes.read-all'] }, 'notas')?.memberVisibility?.seesAll).toBe(true);
  });
});

describe('describeScreen — o rollup separado por raiz (#103)', () => {
  it('diz ao agente que o rollup é separado por raiz, e só esse', () => {
    const measures = [{ key: 'n', op: 'count' as const }];
    const ctx = createSchemaContext([{
      id: 'comunicacoes',
      titleSingular: 'Comunicação',
      titleFieldKey: 'assunto',
      fields: [{ key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin' }],
      rollups: [
        { name: 'por-assunto', groupBy: ['assunto'], measures, byRoot: true },
        { name: 'geral', groupBy: ['assunto'], measures },
      ],
    }]);
    const rollups = describeScreen(ctx, { locale: 'en', messages: {} }, session, 'comunicacoes')?.rollups ?? [];
    expect(rollups.map((rollup) => [rollup.name, 'perRoot' in rollup])).toEqual([['por-assunto', true], ['geral', false]]);
  });
});

describe('describeScreen — a trava que vem do pai (#124)', () => {
  const fields: SchemaScreen['fields'] = [
    { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin' },
    { key: 'obs', label: 'Obs', type: 'text', required: false, order: 1, origin: 'plugin' },
  ];
  const ctx = createSchemaContext([
    { id: 'faturas', titleSingular: 'Fatura', titleFieldKey: 'assunto', fields, lock: { field: 'status', in: ['posted'] } },
    {
      id: 'comunicacoes', titleSingular: 'Linha', titleFieldKey: 'assunto', fields,
      parentFieldKey: 'faturaId', recordLockParent: { collection: 'faturas', field: 'faturaId' },
      lock: { fromParent: true, fields: ['obs'] },
    },
  ]);

  it('diz ao agente de qual pai a tela segue a trava, e o que continua gravável', () => {
    const described = describeScreen(ctx, { locale: 'en', messages: {} }, session, 'comunicacoes');
    expect(described?.parentLock).toEqual({ parentScreen: 'faturas', parentField: 'faturaId', writableFields: ['obs'] });
    expect(described?.lock).toBeUndefined();
  });
});
