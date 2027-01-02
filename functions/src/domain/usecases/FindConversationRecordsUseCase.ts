import type { IPortalRepository } from '../repositories/IPortalRepository';
import type { IRecordSearchRepository } from '../repositories/IRecordSearchRepository';
import { grants } from '../schema/access';
import { collectionPermissionId } from '../schema/access/permission';
import type { ConversationRecord } from '../schema/conversation/conversation';
import { CONVERSATION_MAX_RECORDS } from '../schema/conversation/conversation';
import type { RecordReader } from '../schema/memberVisibility';
import { readerSeesRecords, visibilityLookupOf } from '../schema/memberVisibility';
import { contactValues, normalizeContactEmail } from '../schema/notificationContacts';
import type { SchemaContext } from '../schema/pathResolver';
import { portalSubjectKey } from '../schema/portal';
import type { RecordByPhone } from '../services/conversations/recordsByPhone';
import { findRecordsByPhone } from '../services/conversations/recordsByPhone';
import { readRecordText, readValueByPath } from '../services/customFieldValues';
import { activeGuest } from './PortalAccessUseCases';

export interface FindConversationRecordsDeps {
  portal: Pick<IPortalRepository, 'getScreens' | 'audienceFor' | 'getPortalUser'>;
  schemaContext: (tenantId: string) => Promise<SchemaContext>;
  search: Pick<IRecordSearchRepository, 'searchCandidates' | 'getRecords'>;
}

export type FindConversationRecordsUseCase = {
  /** Os cadastros com este número que QUEM PERGUNTA pode ver, e se cada um já tem acesso ao portal. */
  execute: (tenantId: string, phones: readonly string[], reader: RecordReader) => Promise<ConversationRecord[]>;
};

const emailOf = ({ screen, record }: RecordByPhone): string | null => {
  const values = screen.fields.filter((field) => field.contact === 'email').flatMap((field) => contactValues(readValueByPath(record.data, field.key)));
  return values.map(normalizeContactEmail).find((email) => email !== null) ?? null;
};

export const makeFindConversationRecordsUseCase = (deps: FindConversationRecordsDeps): FindConversationRecordsUseCase => ({
  execute: async (tenantId, phones, reader) => {
    const ctx = await deps.schemaContext(tenantId);
    const matches = await findRecordsByPhone(
      { portal: deps.portal, search: deps.search, screens: async () => [...ctx.screens.values()] },
      tenantId, phones, (collection) => grants(reader.permissions, collectionPermissionId(collection, 'read')),
    );
    // O Admin SDK passa por cima das regras: a visibilidade por registro só vale aqui se for perguntada aqui.
    const visible = await Promise.all(matches.map(async (match) => (await readerSeesRecords(
      visibilityLookupOf(ctx), match.collection, reader, [match.record.data],
      async (root, ids) => {
        const found = await deps.search.getRecords(tenantId, root, ids);
        return new Map(ids.map((id) => [id, found.get(id) ?? null]));
      },
      [match.record.id],
    ))[0]));

    const hasGuest = async (key: string): Promise<boolean> => {
      const userIds = await deps.portal.audienceFor(tenantId, [key]);
      return (await Promise.all(userIds.map((userId) => deps.portal.getPortalUser(tenantId, userId)))).some((guest) => activeGuest(guest) !== null);
    };
    const records = await Promise.all(matches.filter((_, index) => visible[index]).slice(0, CONVERSATION_MAX_RECORDS).map(async (match) => {
      const email = emailOf(match);
      const guest = await hasGuest(portalSubjectKey(match.collection, match.record.id));
      return {
        collection: match.collection, recordId: match.record.id, screen: match.screen.titleSingular,
        title: readRecordText(match.record.data, match.screen.titleFieldKey), email,
        access: guest ? 'guest' as const : email ? 'invitable' as const : 'no-email' as const,
      };
    }));
    return records.sort((a, b) => a.title.localeCompare(b.title) || a.recordId.localeCompare(b.recordId));
  },
});
