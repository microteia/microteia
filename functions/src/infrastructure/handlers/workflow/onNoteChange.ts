import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { RETRIED_EVENT_OPTIONS } from '../shared/retriedEvent';
import { publishChildRecordEvent } from './publishChildRecordEvent';

/** Publica `<prefixo do pai>_note.saved` e `<prefixo do pai>_note.deleted` — ver `publishChildRecordEvent`. */
export const onNoteChange = onDocumentWritten(
  {
    document: 'tenants/{tenantId}/{parent}/{parentId}/notes/{childId}',
    ...RETRIED_EVENT_OPTIONS,
  },
  (event) => publishChildRecordEvent('note', event),
);
