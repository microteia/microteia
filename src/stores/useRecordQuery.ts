import { useEffect, useMemo } from 'react';
import type { EntityRecord } from '../domain/entities';
import type { RecordQuerySpec } from '../domain/services/recordListQuery';
import type { VisibilityRootScope } from '../domain/schema/memberVisibility';
import { useRecords } from './useRecords';
import type { RecordQueryScope } from './useRecords';

const NONE: EntityRecord[] = [];

/**
 * A chave de uma consulta no `RecordStore`: o plano SEM o tamanho, que só muda o quanto se lê dela. A
 * raiz pedida (#75) entra na chave: a mesma consulta numa raiz e no container de trabalho são duas.
 */
export const recordQueryKey = (spec: RecordQuerySpec, scope?: RecordQueryScope | null): string => {
  const { limit, ...base } = spec;
  void limit;
  return JSON.stringify({
    ...base,
    ...(scope?.root ? { root: scope.root } : {}),
    ...(scope?.narrowedOnly ? { narrowedOnly: true } : {}),
  });
};

export interface RecordQueryState {
  records: EntityRecord[];
  /** A consulta já respondeu ao menos uma vez — com dados ou com recusa. */
  loaded: boolean;
}

/**
 * Mantém uma consulta de listagem assinada enquanto o componente estiver montado. `null` não consulta
 * nada — é a listagem que fica na janela da coleção. Com `root`, a consulta alcança aquela raiz mesmo
 * que o container de trabalho seja outro: a aba de filhos de um registro de outro container (#75).
 */
export const useRecordQuery = (spec: RecordQuerySpec | null, root?: VisibilityRootScope | null): RecordQueryState => {
  const { watchQuery, queryResults } = useRecords();
  const serialized = spec ? JSON.stringify([spec, root ?? null]) : '';
  const key = spec ? recordQueryKey(spec, { root: root ?? null }) : '';
  useEffect(() => {
    if (!serialized) return undefined;
    const [parsed, scope] = JSON.parse(serialized) as [RecordQuerySpec, VisibilityRootScope | null];
    return scope ? watchQuery(parsed, { root: scope }) : watchQuery(parsed);
  }, [watchQuery, serialized]);
  const records = key ? queryResults[key] : undefined;
  return useMemo(() => ({ records: records ?? NONE, loaded: records !== undefined }), [records]);
};
