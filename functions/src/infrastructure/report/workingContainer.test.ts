import { describe, it, expect } from 'vitest';
import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaScreen } from '../../domain/schema/pathResolver';
import { createSchemaContext } from '../../domain/schema/pathResolver';
import { workingContainerChoice } from './workingContainer';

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
  A: { nome: 'A', fiscal: 'ana' },
  C: { nome: 'C', fiscal: 'bruno' },
};
const fetcher: IWorkflowRecordFetcher = {
  fetchByIds: async (_tenantId, _collection, ids) => new Map(ids.map((id) => [id, registros[id] ?? null])),
};
const schema = createSchemaContext([empresas], []);
const ana = { uid: 'ana', permissions: ['empresas.read'] };

const choose = (container: unknown, door: boolean, person = ana) =>
  workingContainerChoice({ tenantId: 't1', container, person, door, schema, fetcher });

describe('workingContainerChoice — o container de trabalho de um relatório (#107)', () => {
  it('sem escolha — ausente, vazio ou que não é texto — não estreita', async () => {
    expect(await choose(undefined, false)).toBeNull();
    expect(await choose('  ', false)).toBeNull();
    expect(await choose(42, true)).toBeNull();
  });

  it('fora da porta, estreita o leitor da pessoa — quem decide o que ela vê segue sendo a regra', async () => {
    expect(await choose(' C ', false)).toEqual({ id: 'C', reader: { ...ana, containers: ['C'] } });
  });

  it('a porta estreita ao container que a pessoa VÊ, lendo-o inteiro', async () => {
    expect(await choose('A', true)).toEqual({ id: 'A', reader: { uid: 'ana', permissions: ['*'], containers: ['A'] } });
  });

  it('a porta, com o container que a pessoa não vê ou que não existe, não estreita a container nenhum', async () => {
    expect((await choose('C', true))?.reader.containers).toEqual([]);
    expect((await choose('Z', true))?.reader.containers).toEqual([]);
  });

  it('quem supervisiona os containers abre a porta em qualquer um que exista', async () => {
    const carla = { uid: 'carla', permissions: ['empresas.read-all'] };
    expect((await choose('C', true, carla))?.reader.containers).toEqual(['C']);
  });
});
