import type { IWorkflowQueryRepository, WorkflowQueryRow } from '../../../domain/repositories/IWorkflowQueryRepository';
import {
  matchesSearchTerms,
  pickServerSearchTerm,
  RECORD_SEARCH_FIELD,
  searchQueryTerms,
} from '../../../domain/schema/recordSearch';

/** O que a pessoa digitou, pronto para o banco: o termo que desce e todas as palavras, conferidas depois. */
export interface RecordTextQuery {
  term: string;
  terms: readonly string[];
  /** Quantos registros com o termo a busca lê, no máximo. */
  window: number;
}

/** `null` quando o texto não tem palavra que a busca saiba procurar (menos de duas letras, só pontuação). */
export const recordTextQuery = (text: string, window: number): RecordTextQuery | null => {
  const terms = searchQueryTerms(text);
  const term = pickServerSearchTerm(terms);
  return term === undefined ? null : { term, terms, window };
};

export interface TextScan {
  rows: WorkflowQueryRow[];
  /** Quantos documentos o banco devolveu, antes da conferência das outras palavras. */
  read: number;
  complete: boolean;
}

/**
 * A leitura pelos termos de busca que o servidor grava em cada registro (#151): só os que têm a palavra mais
 * longa, e não a coleção. O termo vai SOZINHO — ao lado de outro filtro, o `array-contains` pediria um índice
 * composto que uma coleção criada em execução não tem como declarar —, e o resto quem chama confere em
 * memória.
 */
export const scanByText = async (
  repository: IWorkflowQueryRepository,
  tenantId: string,
  collection: string,
  { term, terms, window }: RecordTextQuery,
): Promise<TextScan> => {
  const candidates = await repository.queryByEquality(
    tenantId,
    collection,
    [{ path: RECORD_SEARCH_FIELD, value: term, op: 'array-contains' }],
    window,
  );
  return {
    rows: candidates.filter((row) => matchesSearchTerms(row.data[RECORD_SEARCH_FIELD], terms)),
    read: candidates.length,
    complete: candidates.length < window,
  };
};
