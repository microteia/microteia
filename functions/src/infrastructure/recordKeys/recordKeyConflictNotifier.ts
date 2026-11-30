import type { DispatchNotificationUseCase } from '../../domain/usecases/DispatchNotificationUseCase';
import type { RecordKeyAdoptionState } from '../../domain/schema/recordKeyAdoption';
import type { SchemaContext } from '../../domain/schema/screenEntity';
import { resolveEntityKeys } from '../../domain/schema/screenEntity';
import { recordKeyConflictNotice } from '../../domain/services/recordKeyConflictNotice';

export interface RecordKeyConflictNotifierDeps {
  schemaContext: (tenantId: string) => Promise<SchemaContext>;
  dispatch: DispatchNotificationUseCase;
}

/**
 * Avisa quem administra as telas que a adoção achou registros antigos a corrigir. A montagem é de
 * `recordKeyConflictNotice` (pura); aqui só se acham os nomes — a tela e os campos de cada chave, como
 * a pessoa os lê na listagem — DECLARADOS. Traduzi-los é de quem entrega, no idioma de cada leitor:
 * traduzidos aqui, no idioma gravado do escritório, saíam em inglês para o escritório que nunca gravou
 * um (#87).
 */
export const notifyRecordKeyConflicts = async (
  deps: RecordKeyConflictNotifierDeps,
  tenantId: string,
  collection: string,
  state: RecordKeyAdoptionState,
): Promise<void> => {
  if (Object.keys(state.pending).length === 0 || state.issueCount === 0) return;
  const ctx = await deps.schemaContext(tenantId);
  const screen = ctx.screens.get(collection);
  const fieldLabel = (key: string): string => screen?.fields.find((field) => field.key === key)?.label || key;
  const keyFieldLabels = resolveEntityKeys(ctx, collection)
    .filter((key) => state.pending[key.name] !== undefined)
    .map((key) => key.fields.map(fieldLabel));

  const request = recordKeyConflictNotice({
    tenantId,
    collection,
    state,
    screenId: screen?.id ?? collection,
    screenTitle: screen ? screen.titlePlural ?? screen.titleSingular : collection,
    keyFieldLabels: keyFieldLabels.length > 0 ? keyFieldLabels : Object.keys(state.pending).map((name) => [name]),
  });
  if (request) await deps.dispatch.execute(request);
};
