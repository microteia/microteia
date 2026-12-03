import { useEffect, useMemo } from 'react';
import { RECORD_WINDOW_DEFAULT } from '../domain/repositories/IRecordRepository';
import type { VisibilityRootScope } from '../domain/schema/memberVisibility';
import { useRecords } from './useRecords';

/**
 * Mantém assinadas as janelas das coleções DENTRO de uma raiz enquanto o componente estiver montado —
 * só quando o container de trabalho a deixa de fora (#75). Na raiz que a janela comum já alcança, não lê
 * nada a mais. O que chega passa a ser CONHECIDO (é opção de seletor), e não entra na lista de ninguém.
 */
export const useRootWindows = (collections: readonly string[], root: VisibilityRootScope | null): void => {
  const { watchQuery } = useRecords();
  const key = useMemo(
    () => JSON.stringify([root, [...new Set(collections.filter((collection) => collection !== ''))].sort()]),
    [collections, root],
  );
  useEffect(() => {
    const [scope, wanted] = JSON.parse(key) as [VisibilityRootScope | null, string[]];
    if (!scope) return undefined;
    const releases = wanted.map((collection) => watchQuery(
      { collection, limit: RECORD_WINDOW_DEFAULT, anyOf: [], allOf: [], range: null, orderBy: null },
      { root: scope, narrowedOnly: true },
    ));
    return () => releases.forEach((release) => release());
  }, [key, watchQuery]);
};
