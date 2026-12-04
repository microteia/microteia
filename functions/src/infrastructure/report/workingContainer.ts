import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaContext } from '../../domain/schema/pathResolver';
import type { RecordReader } from '../../domain/schema/memberVisibility';
import { containerCollectionOf, narrowReaderToContainer, resolveMemberVisibility } from '../../domain/schema/memberVisibility';
import { UNRESTRICTED_PERMISSION } from '../../domain/schema/access/memberPermissions';
import { readerFetcher } from '../workflow/query/readerScope';
import type { WorkingContainerChoice } from './runReportQuery';

export interface WorkingContainerRequest {
  tenantId: string;
  /** O que veio no pedido — texto livre, conferido aqui. */
  container: unknown;
  /** A pessoa que roda o relatório. */
  person: RecordReader;
  /** O relatório é uma porta avalizada (#33): lê sem o recorte por registro de quem a abre. */
  door: boolean;
  schema: SchemaContext;
  fetcher: IWorkflowRecordFetcher;
}

/**
 * O leitor de um relatório rodado com o container de trabalho escolhido (#107), ou `null` sem escolha.
 *
 * Fora da porta, o estreitamento do leitor da pessoa basta: o container que ela não vê fica de fora da
 * interseção com o que ela vê, e o relatório volta vazio — nunca com os dados de outro container.
 *
 * A porta lê sem o recorte da pessoa, e é por isso que ela pede a conferência à parte: estreitada a um
 * container escolhido à mão, ela entregaria o total por empresa de um relatório que só entregava o da
 * organização. Ela estreita só ao container que a pessoa VÊ; ao que não vê, a nenhum — o mesmo vazio
 * do caminho comum, sem dizer se ele existe.
 */
export const workingContainerChoice = async ({
  tenantId,
  container,
  person,
  door,
  schema,
  fetcher,
}: WorkingContainerRequest): Promise<WorkingContainerChoice | null> => {
  const id = typeof container === 'string' ? container.trim() : '';
  if (id === '') return null;
  if (!door) return { id, reader: narrowReaderToContainer(person, id) ?? { ...person, containers: [] } };

  const collection = containerCollectionOf(
    [...schema.screens.keys()].map((key) => [key, resolveMemberVisibility(schema, key)] as const),
  );
  const seen = collection === null
    ? null
    : (await readerFetcher(fetcher, schema, person).fetchByIds(tenantId, collection, [id])).get(id) ?? null;
  return {
    id,
    reader: { uid: person.uid, permissions: [UNRESTRICTED_PERMISSION], containers: seen === null ? [] : [id] },
  };
};
