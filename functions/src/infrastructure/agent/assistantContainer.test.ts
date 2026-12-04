import { describe, it, expect } from 'vitest';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import { createSchemaContext } from '../../domain/schema/pathResolver';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { assistantContainer } from './assistantContainer';

const empresas: SchemaScreen = {
  id: 'empresas',
  titleSingular: 'Empresa',
  titleFieldKey: 'nome',
  fields: [
    { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'fiscal', label: 'Fiscal', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
  ],
  memberVisibility: { userFields: ['fiscal'], container: true },
};

const registros: Record<string, Record<string, unknown>> = {
  A: { nome: 'Padaria Sol', fiscal: 'ana' },
  B: { nome: '', fiscal: 'ana' },
  C: { nome: 'Mercado Lua', fiscal: 'bruno' },
};
const fetcher: IWorkflowRecordFetcher = {
  fetchByIds: async (_tenantId, _collection, ids) => new Map(ids.map((id) => [id, registros[id] ?? null])),
};
const catalog: MessageCatalog = { locale: 'en', messages: {} };
const ana = { uid: 'ana', permissions: ['empresas.read'] };

const resolve = (container: unknown, screens: SchemaScreen[] = [empresas]) =>
  assistantContainer({ tenantId: 't1', container, person: ana, schema: createSchemaContext(screens, []), fetcher, catalog });

describe('assistantContainer — o container de trabalho apresentado ao modelo (#111)', () => {
  it('o container que a pessoa vê vem com o título do registro e o rótulo da tela', async () => {
    expect(await resolve(' A ')).toEqual({ id: 'A', title: 'Padaria Sol', collection: 'empresas', screen: 'Empresa' });
  });

  it('sem título, o id identifica o registro', async () => {
    expect((await resolve('B'))?.title).toBe('B');
  });

  it('o container que ela não vê, o que não existe e a ausência de escolha viram "todos os meus"', async () => {
    expect(await resolve('C')).toBeNull();
    expect(await resolve('Z')).toBeNull();
    expect(await resolve('')).toBeNull();
    expect(await resolve(undefined)).toBeNull();
  });

  it('o escritório sem tela de container não tem o que escolher', async () => {
    expect(await resolve('A', [{ ...empresas, memberVisibility: { userFields: ['fiscal'] } }])).toBeNull();
  });
});
