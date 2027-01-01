import type { IPortalRepository, PortalUserRecord } from '../repositories/IPortalRepository';
import type { IRecordSearchRepository } from '../repositories/IRecordSearchRepository';
import { activeGuest } from './PortalAccessUseCases';
import { portalSubjectKey, isPortalSubjectScreen } from '../schema/portal';
import { searchFieldsOf } from '../schema/recordSearch';
import type { SchemaScreen } from '../schema/screenEntity';
import { isSamePhone, phoneSearchTerms } from '../services/conversations/phoneMatch';

const CANDIDATES_PER_TERM = 50;

export interface RecognizeConversationGuestDeps {
  portal: Pick<IPortalRepository, 'getScreens' | 'audienceFor' | 'getPortalUser'>;
  screens: (tenantId: string) => Promise<readonly SchemaScreen[]>;
  search: Pick<IRecordSearchRepository, 'searchCandidates'>;
}

export type RecognizeConversationGuestUseCase = {
  /** O convidado cujo cadastro tem este número — só quando é UM. Serve para escolher para onde o código vai, e mais nada. */
  execute: (tenantId: string, phones: readonly string[]) => Promise<PortalUserRecord | null>;
};

/**
 * De quem pode ser este número. Procura só nas telas que recebem convidados, nos campos que a tela declarou como
 * telefone (`contact: 'phone'`) e pesquisáveis — é a busca gravada que faz disso uma consulta, e não uma varredura.
 */
export const makeRecognizeConversationGuestUseCase = (deps: RecognizeConversationGuestDeps): RecognizeConversationGuestUseCase => ({
  execute: async (tenantId, phones) => {
    const terms = phoneSearchTerms(phones);
    if (terms.length === 0) return null;
    const [portalScreens, screens] = await Promise.all([deps.portal.getScreens(tenantId), deps.screens(tenantId)]);
    const subjects = new Set(portalScreens.filter(isPortalSubjectScreen).map((screen) => screen.collection));

    const keys = new Set<string>();
    await Promise.all(screens.flatMap((screen) => {
      const collection = screen.collection || screen.id;
      const fields = searchFieldsOf(screen).filter((field) => field.contact === 'phone');
      if (!subjects.has(collection) || fields.length === 0) return [];
      return terms.map(async (term) => {
        for (const record of await deps.search.searchCandidates(tenantId, collection, term, CANDIDATES_PER_TERM)) {
          if (fields.some((field) => isSamePhone(record.data[field.key], phones))) keys.add(portalSubjectKey(collection, record.id));
        }
      });
    }));
    if (keys.size === 0) return null;

    const userIds = await deps.portal.audienceFor(tenantId, [...keys]);
    const guests = (await Promise.all(userIds.map((userId) => deps.portal.getPortalUser(tenantId, userId)))).filter((guest) => activeGuest(guest) !== null);
    // Dois convidados com o mesmo número: escolher um deles seria mandar o código à pessoa errada.
    return guests.length === 1 ? guests[0] : null;
  },
});
