import { describe, it, expect } from 'vitest';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import { createSchemaContext } from '../../domain/schema/pathResolver';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { ASSISTANT_CONTEXT_TITLE_MAX_CHARS } from '../../domain/schema/assistant/assistantConversation';
import { assistantView } from './assistantView';

const pedidos: SchemaScreen = {
  id: 'pedidos',
  titleSingular: '@example.sales/order.title',
  titlePlural: '@example.sales/order.title-plural',
  titleFieldKey: 'nome',
  fields: [
    { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'fiscal', label: 'Fiscal', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
  ],
  memberVisibility: { userFields: ['fiscal'] },
};

const registros: Record<string, Record<string, unknown>> = {
  A: { nome: 'Pedido 1042', fiscal: 'ana' },
  B: { nome: '', fiscal: 'ana' },
  C: { nome: 'Pedido sigiloso', fiscal: 'bruno' },
  D: { nome: 'x'.repeat(500), fiscal: 'ana' },
};
const fetcher: IWorkflowRecordFetcher = {
  fetchByIds: async (_tenantId, _collection, ids) => new Map(ids.map((id) => [id, registros[id] ?? null])),
};
const catalog: MessageCatalog = { locale: 'pt-BR', messages: { 'example.sales/order.title': 'Pedido', 'example.sales/order.title-plural': 'Pedidos' } };

const resolve = (view: { collection: string; recordId?: string } | undefined, permissions = ['pedidos.read']) =>
  assistantView({ tenantId: 't1', view, person: { uid: 'ana', permissions }, schema: createSchemaContext([pedidos], []), fetcher, catalog });

describe('assistantView — a tela aberta que acompanha a pergunta (#160)', () => {
  it('o registro que a pessoa vê vem com o título dele e o rótulo da tela no idioma dela', async () => {
    expect(await resolve({ collection: 'pedidos', recordId: 'A' })).toEqual({
      type: 'context', collection: 'pedidos', screen: 'Pedido', recordId: 'A', title: 'Pedido 1042',
    });
  });

  it('a lista aberta vai sem registro, pelo nome no plural', async () => {
    expect(await resolve({ collection: 'pedidos' })).toEqual({ type: 'context', collection: 'pedidos', screen: 'Pedidos' });
  });

  it('sem título, o id identifica; e o título comprido é cortado', async () => {
    expect((await resolve({ collection: 'pedidos', recordId: 'B' }))?.title).toBe('B');
    expect((await resolve({ collection: 'pedidos', recordId: 'D' }))?.title).toHaveLength(ASSISTANT_CONTEXT_TITLE_MAX_CHARS);
  });

  it('o registro de outra pessoa e o que não existe somem, sem virar "a lista"', async () => {
    expect(await resolve({ collection: 'pedidos', recordId: 'C' })).toBeNull();
    expect(await resolve({ collection: 'pedidos', recordId: 'Z' })).toBeNull();
  });

  it('a coleção sem leitura, a que não é tela e a ausência somem', async () => {
    expect(await resolve({ collection: 'pedidos', recordId: 'A' }, ['outra.read'])).toBeNull();
    expect(await resolve({ collection: 'members', recordId: 'A' }, ['*'])).toBeNull();
    expect(await resolve(undefined)).toBeNull();
  });
});
