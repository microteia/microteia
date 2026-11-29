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
