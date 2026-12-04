import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaContext } from '../../domain/schema/screenEntity';
import type { RecordReader } from '../../domain/schema/memberVisibility';
import { containerCollectionOf, resolveMemberVisibility } from '../../domain/schema/memberVisibility';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { resolveLabel } from '../../domain/schema/i18n/messageRef';
import { recordSearchTitle } from '../../domain/schema/recordSearch';
import type { AssistantWorkingContainer } from '../../domain/services/assistantPrompt';
import { readerFetcher } from '../workflow/query/readerScope';

export interface AssistantContainerRequest {
  tenantId: string;
  /** O que veio no pedido — texto livre, conferido aqui. */
  container: unknown;
  person: RecordReader;
  schema: SchemaContext;
  fetcher: IWorkflowRecordFetcher;
  catalog: MessageCatalog;
}

/**
 * O container de trabalho escolhido na barra do topo, como o assistente o apresenta ao modelo (#111),
 * ou `null`.
 *
 * Ele é lido COM o recorte da pessoa: o container que ela não vê vira `null`, e o turno segue como
 * "todos os meus" — o mesmo resultado que as ferramentas dariam, sem um título que contasse que ele
 * existe. Sem tela de container no escritório, também `null`: não há o que escolher.
 */
export const assistantContainer = async ({
  tenantId,
  container,
  person,
  schema,
  fetcher,
  catalog,
}: AssistantContainerRequest): Promise<AssistantWorkingContainer | null> => {
  const id = typeof container === 'string' ? container.trim() : '';
  if (id === '') return null;
  const collection = containerCollectionOf(
    [...schema.screens.keys()].map((key) => [key, resolveMemberVisibility(schema, key)] as const),
  );
  if (collection === null) return null;
  const data = (await readerFetcher(fetcher, schema, person).fetchByIds(tenantId, collection, [id])).get(id) ?? null;
  if (data === null) return null;
  const screen = schema.screens.get(collection);
  return {
    id,
    collection,
    screen: screen ? resolveLabel(catalog, screen.titleSingular) : collection,
    // O título que é uma referência fica sem salto: o id ainda identifica o registro para o modelo.
    title: (screen ? recordSearchTitle(screen, data) : '') || id,
  };
};
