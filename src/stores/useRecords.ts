import { createContext, useContext } from 'react';
import type { EntityRecord, EntityRecordValues } from '../domain/entities';
import type { RecordCountSpec, RecordQuerySpec } from '../domain/services/recordListQuery';
import type { VisibilityRootScope } from '../domain/schema/memberVisibility';

/**
 * A raiz que uma consulta precisa alcançar (#75): a do registro aberto, quando o container de trabalho
 * é outro. `narrowedOnly` é o pedido que só existe por causa dela — sem nada a estreitar, não consulta.
 */
export interface RecordQueryScope {
  root: VisibilityRootScope | null;
  narrowedOnly?: boolean;
}

export interface RecordStoreState {
  /** Registros por COLEÇÃO — a mesma chave que identifica a tela e a entidade. */
  recordsByCollection: Record<string, EntityRecord[]>;
  allRecords: EntityRecord[];
  /**
   * A janela carregada MAIS os registros trazidos do servidor por id (`ensureRecords`) ou por busca
   * (`searchRecords`). É o que resolve o nome de um registro apontado e o que o seletor de referência
   * oferece. A listagem continua lendo `recordsByCollection`: um registro achado por busca não entra
   * na lista de ninguém.
   */
  knownRecordsByCollection: Record<string, EntityRecord[]>;
  /** As coleções cuja assinatura já respondeu. Uma que ninguém pediu não está aqui, nem em `recordsByCollection`. */
  loadedCollections: ReadonlySet<string>;
  /**
   * Pede que as coleções fiquem assinadas — os `limit` mais recentes — enquanto quem pede precisar;
   * devolve a função que solta. Use `useRecordDemand`, que faz isso no ciclo de vida do componente.
   */
  demand: (collections: readonly string[], limit: number) => () => void;
  /** Pede uma consulta de listagem (`planRecordListQuery`) enquanto quem pede precisar. Use `useRecordQuery`. */
  watchQuery: (spec: RecordQuerySpec, scope?: RecordQueryScope) => () => void;
  /** O que cada consulta pedida entregou, pela chave do plano sem o tamanho (`recordQueryKey`). */
  queryResults: Record<string, EntityRecord[]>;
  /** Quantos registros atendem às cláusulas e ao intervalo, contados no servidor, com a visibilidade de quem lê. */
  countRecords: (spec: RecordCountSpec) => Promise<number>;
  /** A soma de um campo nos registros que atendem às cláusulas e ao intervalo, feita no servidor, com a visibilidade de quem lê. */
  sumRecords: (spec: RecordCountSpec, field: string) => Promise<number>;
  /** Traz, numa leitura por lote, os registros pedidos que ninguém carregou ainda. Pedido repetido não lê de novo. */
  ensureRecords: (collection: string, ids: readonly string[]) => void;
  /**
   * A busca no servidor. O que volta passa a ser conhecido — o seletor o oferece, o cartão o nomeia. Com
   * `root`, responde por aquela raiz mesmo que o container de trabalho seja outro (#75).
   */
  searchRecords: (collection: string, text: string, limit: number, root?: VisibilityRootScope | null) => Promise<EntityRecord[]>;
  isLoading: boolean;
  createRecord: (
    collection: string,
    data: EntityRecordValues,
    recordId?: string,
  ) => Promise<EntityRecord>;
  /** Id gerado no cliente para um registro que ainda não existe. Ver `IRecordRepository.newId`. */
  newRecordId: (collection: string) => string;
  updateRecord: (collection: string, recordId: string, data: EntityRecordValues) => Promise<void>;
  deleteRecord: (collection: string, recordId: string) => Promise<void>;
}

export const RecordContext = createContext<RecordStoreState | null>(null);

export const useRecords = (): RecordStoreState => {
  const ctx = useContext(RecordContext);
  if (!ctx) throw new Error('useRecords must be used within RecordStoreProvider');
  return ctx;
};
