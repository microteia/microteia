import { RECORD_KEY_REFS_FIELD } from '../schema/recordKeys';
import { RECORD_SEARCH_FIELD } from '../schema/recordSearch';
import { VISIBILITY_ROOT_FIELD } from '../schema/memberVisibility';

/**
 * Os campos que a plataforma grava SOBRE um registro sem que nada tenha acontecido a ele: a
 * contabilidade das reservas de chave (`keyRefs`, gravada pela adoção), os termos de busca
 * (`searchTerms`, gravados pela derivação) e a raiz da visibilidade herdada (`visibilityRoot`, carimbada
 * pelo backfill nos registros que já existiam, #66). Nenhum caminho de negócio grava qualquer um deles sozinho —
 * o formulário e a automação os levam junto do valor que os justifica, ou não os levam.
 */
const BOOKKEEPING_FIELDS: ReadonlySet<string> = new Set([RECORD_KEY_REFS_FIELD, RECORD_SEARCH_FIELD, VISIBILITY_ROOT_FIELD]);

/**
 * O carimbo de criação que faltava (#77) também é contabilidade, mas só quando PREENCHE: o registro
 * gravado por fora do kernel nasce sem `createdAt` e ganha a data de criação do documento depois. Trocar
 * uma data que existia não é carimbo — nada no kernel faz isso, e não pode passar calado.
 */
const RECORD_CREATED_AT_FIELD = 'createdAt';

const isMissing = (value: unknown): boolean => value === undefined || value === null;

const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

/**
 * A gravação só mexeu em contabilidade. Não é fato de negócio: não publica `.saved`, não audita, não
 * recalcula agregado, não reprojeta o portal — e não rederiva a busca, que é quem a gravou. Sem isso,
 * cada registro salvo produziria um segundo `.saved` e uma segunda linha de auditoria, um segundo
 * depois do primeiro, sem mudança nenhuma que alguém tenha feito.
 */
export const isBookkeepingWrite = (
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): boolean => {
  if (!before || !after) return false;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  let touched = false;
  for (const key of keys) {
    if (sameJson(before[key], after[key])) continue;
    const fillsCreatedAt = key === RECORD_CREATED_AT_FIELD && isMissing(before[key]) && !isMissing(after[key]);
    if (!BOOKKEEPING_FIELDS.has(key) && !fillsCreatedAt) return false;
    touched = true;
  }
  return touched;
};

/**
 * O registro como quem está FORA da plataforma o lê (#76): sem os campos que ela mantém para si. O
 * agente recebia `searchTerms` em cada resultado — tokens gastos em até 200 registros, um campo que o
 * `describe_screen` não anuncia e que o modelo tratava como dado, citando e filtrando por ele. O
 * cliente já os tira na leitura; o agente lia o documento cru.
 */
export const withoutBookkeeping = (record: Record<string, unknown>): Record<string, unknown> => {
  if (![...BOOKKEEPING_FIELDS].some((key) => key in record)) return record;
  const copy = { ...record };
  for (const key of BOOKKEEPING_FIELDS) delete copy[key];
  return copy;
};
