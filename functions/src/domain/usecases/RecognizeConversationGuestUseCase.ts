import type { IPortalRepository, PortalUserRecord } from '../repositories/IPortalRepository';
import { portalSubjectKey } from '../schema/portal';
import type { RecordsByPhoneDeps } from '../services/conversations/recordsByPhone';
import { findRecordsByPhone } from '../services/conversations/recordsByPhone';
import { activeGuest } from './PortalAccessUseCases';

export interface RecognizeConversationGuestDeps extends RecordsByPhoneDeps {
  portal: Pick<IPortalRepository, 'getScreens' | 'audienceFor' | 'getPortalUser'>;
}

export type RecognizeConversationGuestUseCase = {
  /** O convidado cujo cadastro tem este número — só quando é UM. Serve para escolher para onde o código vai, e mais nada. */
  execute: (tenantId: string, phones: readonly string[]) => Promise<PortalUserRecord | null>;
};

export const makeRecognizeConversationGuestUseCase = (deps: RecognizeConversationGuestDeps): RecognizeConversationGuestUseCase => ({
  execute: async (tenantId, phones) => {
    const records = await findRecordsByPhone(deps, tenantId, phones);
    if (records.length === 0) return null;
    const userIds = await deps.portal.audienceFor(tenantId, records.map(({ collection, record }) => portalSubjectKey(collection, record.id)));
    const guests = (await Promise.all(userIds.map((userId) => deps.portal.getPortalUser(tenantId, userId)))).filter((guest) => activeGuest(guest) !== null);
    // Dois convidados com o mesmo número: escolher um deles seria mandar o código à pessoa errada.
    return guests.length === 1 ? guests[0] : null;
  },
});
