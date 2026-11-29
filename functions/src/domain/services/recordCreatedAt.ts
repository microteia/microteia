import type { SchemaContext } from '../schema/pathResolver';

/** O registro como o gatilho o recebe: os dados, a criação do DOCUMENTO e a versão lida. */
export interface CreatedAtCandidate {
  id: string;
  data: Record<string, unknown>;
  documentCreatedAt: Date | null;
  version: string;
}

export interface IRecordCreatedAtRepository {
  /**
   * Grava só o `createdAt`, condicionado à versão lida. Devolve a versão NOVA, ou `null` quando o
   * registro mudou ou sumiu no meio — a gravação seguinte o carimba.
   */
  stampCreatedAt(tenantId: string, collection: string, record: CreatedAtCandidate, createdAt: Date): Promise<string | null>;
}

export interface RecordCreatedAtDeps {
  repository: IRecordCreatedAtRepository;
  schemaContext: (tenantId: string) => Promise<SchemaContext>;
}

export interface CreatedAtStamp {
  createdAt: Date;
  version: string;
}

const hasCreatedAt = (data: Record<string, unknown>): boolean =>
  data.createdAt !== undefined && data.createdAt !== null;

/**
 * O registro gravado por FORA do kernel (#77) — seed, importação por script, function de extensão com o
 * Admin SDK — nasce sem `createdAt`, e a listagem de quem vê a coleção inteira ordena por ele no
 * servidor: o Firestore deixa de fora o documento sem o campo ordenado, e o registro some da lista do
 * dono enquanto o membro restrito, cuja consulta ordena em memória, o vê. Todo caminho do kernel já
 * grava a data; aqui ela é preenchida com a criação do documento, que é o que ela teria sido.
 *
 * O caso comum sai sem leitura nenhuma. A tela é conferida porque só registro de tela é listado — a
 * coleção própria de uma extensão não ganha um campo que ninguém pediu.
 */
export const stampMissingCreatedAt = async (
  tenantId: string,
  collection: string,
  after: CreatedAtCandidate | null,
  deps: RecordCreatedAtDeps,
): Promise<CreatedAtStamp | null> => {
  if (!after || hasCreatedAt(after.data) || !after.documentCreatedAt) return null;
  const ctx = await deps.schemaContext(tenantId);
  if (!ctx.screens.has(collection)) return null;
  const version = await deps.repository.stampCreatedAt(tenantId, collection, after, after.documentCreatedAt);
  return version === null ? null : { createdAt: after.documentCreatedAt, version };
};
