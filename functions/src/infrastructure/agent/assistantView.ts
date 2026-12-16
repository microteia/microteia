import type { IWorkflowRecordFetcher } from '../../domain/repositories/IWorkflowRecordFetcher';
import type { SchemaContext } from '../../domain/schema/screenEntity';
import type { RecordReader } from '../../domain/schema/memberVisibility';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import type { AssistantContextPart, AssistantOpenView } from '../../domain/schema/assistant/assistantConversation';
import { ASSISTANT_CONTEXT_TITLE_MAX_CHARS } from '../../domain/schema/assistant/assistantConversation';
import { resolveLabel } from '../../domain/schema/i18n/messageRef';
import { recordSearchTitle } from '../../domain/schema/recordSearch';
import { grants } from '../../domain/schema/access/memberPermissions';
import { collectionPermissionId } from '../../domain/schema/access/permission';
import { readerFetcher } from '../workflow/query/readerScope';

export interface AssistantViewRequest {
  tenantId: string;
  view: AssistantOpenView | undefined;
  person: RecordReader;
  schema: SchemaContext;
  fetcher: IWorkflowRecordFetcher;
  catalog: MessageCatalog;
}

/**
 * A tela que a pessoa tinha aberta ao perguntar, como a conversa a guarda (#160), ou `null`.
 *
 * O pedido é texto de quem o mandou. A tela que não existe, a coleção que a pessoa não lê e o registro fora
 * do recorte dela somem calados: um título ali contaria que o registro existe. O registro que não se deixa
 * ler não vira "a lista" — a pergunta sobre "este" passaria a falar de todos.
 */
export const assistantView = async ({
  tenantId,
  view,
  person,
  schema,
  fetcher,
  catalog,
}: AssistantViewRequest): Promise<AssistantContextPart | null> => {
  const screen = view && schema.screens.get(view.collection);
  if (!view || !screen) return null;
  const { collection, recordId } = view;
  if (!grants(person.permissions, collectionPermissionId(collection, 'read'))) return null;
  if (!recordId) {
    return { type: 'context', collection, screen: resolveLabel(catalog, screen.titlePlural ?? screen.titleSingular) };
  }
  const data = (await readerFetcher(fetcher, schema, person).fetchByIds(tenantId, collection, [recordId])).get(recordId) ?? null;
  if (data === null) return null;
  const title = (recordSearchTitle(screen, data) || recordId).slice(0, ASSISTANT_CONTEXT_TITLE_MAX_CHARS);
  return { type: 'context', collection, screen: resolveLabel(catalog, screen.titleSingular), recordId, title };
};
