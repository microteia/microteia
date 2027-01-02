import type { IPortalRepository } from '../../repositories/IPortalRepository';
import type { IRecordSearchRepository, SearchableRecord } from '../../repositories/IRecordSearchRepository';
import { isPortalSubjectScreen } from '../../schema/portal';
import { searchFieldsOf } from '../../schema/recordSearch';
import type { SchemaScreen } from '../../schema/screenEntity';
import { isSamePhone, phoneSearchTerms } from './phoneMatch';

const CANDIDATES_PER_TERM = 50;

export interface RecordsByPhoneDeps {
  portal: Pick<IPortalRepository, 'getScreens'>;
  screens: (tenantId: string) => Promise<readonly SchemaScreen[]>;
  search: Pick<IRecordSearchRepository, 'searchCandidates'>;
}

export interface RecordByPhone {
  collection: string;
  screen: SchemaScreen;
  record: SearchableRecord;
}

/**
 * Os registros que têm este número. Procura só nas telas que recebem convidados, nos campos que a tela declarou como
 * telefone (`contact: 'phone'`) e pesquisáveis — é a busca gravada que faz disso uma consulta, e não uma varredura.
 */
export const findRecordsByPhone = async (
  deps: RecordsByPhoneDeps, tenantId: string, phones: readonly string[], mayRead: (collection: string) => boolean = () => true,
): Promise<RecordByPhone[]> => {
  const terms = phoneSearchTerms(phones);
  if (terms.length === 0) return [];
  const [portalScreens, screens] = await Promise.all([deps.portal.getScreens(tenantId), deps.screens(tenantId)]);
  const subjects = new Set(portalScreens.filter(isPortalSubjectScreen).map((screen) => screen.collection));

  const found = new Map<string, RecordByPhone>();
  await Promise.all(screens.flatMap((screen) => {
    const collection = screen.collection || screen.id;
    const fields = searchFieldsOf(screen).filter((field) => field.contact === 'phone');
    if (!subjects.has(collection) || fields.length === 0 || !mayRead(collection)) return [];
    return terms.map(async (term) => {
      for (const record of await deps.search.searchCandidates(tenantId, collection, term, CANDIDATES_PER_TERM)) {
        if (fields.some((field) => isSamePhone(record.data[field.key], phones))) found.set(`${collection}/${record.id}`, { collection, screen, record });
      }
    });
  }));
  return [...found.values()];
};
