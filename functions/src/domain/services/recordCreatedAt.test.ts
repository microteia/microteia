import { describe, expect, it, vi } from 'vitest';
import { createSchemaContext } from '../schema/screenEntity';
import { isBookkeepingWrite } from './recordBookkeeping';
import { stampMissingCreatedAt } from './recordCreatedAt';
import type { CreatedAtCandidate, RecordCreatedAtDeps } from './recordCreatedAt';

const ctx = createSchemaContext([{ id: 'notas', titleSingular: 'Nota', titleFieldKey: 'titulo', fields: [] }], [], []);
const born = new Date('2026-11-01T12:00:00Z');

const depsWith = (stamped: string | null = '200:0') => {
  const stampCreatedAt = vi.fn(async () => stamped);
  const schemaContext = vi.fn(async () => ctx);
  const deps: RecordCreatedAtDeps = { repository: { stampCreatedAt }, schemaContext };
  return { deps, stampCreatedAt, schemaContext };
};

const record = (data: Record<string, unknown>, documentCreatedAt: Date | null = born): CreatedAtCandidate =>
  ({ id: 'n1', data, documentCreatedAt, version: '100:0' });

describe('o registro gravado por fora do kernel ganha o `createdAt` que faltava (#77)', () => {
  it('carimba com a criação do documento, sobre a versão lida, e devolve a versão nova', async () => {
    const { deps, stampCreatedAt } = depsWith();
    const candidate = record({ titulo: 'Semeada' });
    expect(await stampMissingCreatedAt('t1', 'notas', candidate, deps)).toEqual({ createdAt: born, version: '200:0' });
    expect(stampCreatedAt).toHaveBeenCalledWith('t1', 'notas', candidate, born);
  });

  it('o registro que já tem a data sai sem ler a tela — é o caso de toda gravação do kernel', async () => {
    const { deps, stampCreatedAt, schemaContext } = depsWith();
    expect(await stampMissingCreatedAt('t1', 'notas', record({ titulo: 'A', createdAt: born }), deps)).toBeNull();
    expect(schemaContext).not.toHaveBeenCalled();
    expect(stampCreatedAt).not.toHaveBeenCalled();
  });

  it('coleção sem tela não ganha campo: só registro de tela é listado', async () => {
    const { deps, stampCreatedAt } = depsWith();
    expect(await stampMissingCreatedAt('t1', 'dadosDaExtensao', record({ x: 1 }), deps)).toBeNull();
    expect(stampCreatedAt).not.toHaveBeenCalled();
  });

  it('apagado, ou sem a hora de criação do documento, não há o que carimbar', async () => {
    const { deps, stampCreatedAt } = depsWith();
    expect(await stampMissingCreatedAt('t1', 'notas', null, deps)).toBeNull();
    expect(await stampMissingCreatedAt('t1', 'notas', record({ titulo: 'A' }, null), deps)).toBeNull();
    expect(stampCreatedAt).not.toHaveBeenCalled();
  });

  it('o registro mudou no meio: nada é devolvido, e a gravação seguinte o carimba', async () => {
    const { deps } = depsWith(null);
    expect(await stampMissingCreatedAt('t1', 'notas', record({ titulo: 'A' }), deps)).toBeNull();
  });

  it('a gravação do carimbo é contabilidade: nem `.saved`, nem auditoria, nem busca de novo', () => {
    expect(isBookkeepingWrite({ titulo: 'A', searchTerms: ['a'] }, { titulo: 'A', searchTerms: ['a'], createdAt: born })).toBe(true);
  });
});
