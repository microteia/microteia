import { useCallback, useMemo } from 'react';
import { useRecords } from '../../stores/useRecords';
import { useRootWindows } from '../../stores/useRootWindows';
import { formRootScope, sameRootReferences, VISIBILITY_ROOT_FIELD } from '../../domain/schema/memberVisibility';
import type { VisibilityRootScope } from '../../domain/schema/memberVisibility';
import type { FieldDefinition } from '../../domain/entities';
import { useVisibilityLookup } from './useVisibilityLookup';

const NO_COLLECTIONS: string[] = [];

export interface RecordRootPickers {
  /** A raiz que a gravação vai carimbar, ou `null` — a tela não herda, ou a fonte ainda está vazia. */
  root: VisibilityRootScope | null;
  /** A opção que a raiz deixa oferecer. Campo fora da integridade de mesma raiz oferece tudo. */
  inRoot: (field: FieldDefinition, optionValue: string) => boolean;
}

const stampOf = (record: unknown): unknown => (record as Record<string, unknown>)[VISIBILITY_ROOT_FIELD];

/**
 * Os seletores de um formulário de registro seguem a raiz DO REGISTRO, e não o container de trabalho
 * (#75): é ela que a integridade de mesma raiz (#71) confere no servidor, e uma opção de outra raiz é
 * recusada ao salvar. A raiz sai dos valores em edição — trocar a empresa troca as opções —, e as
 * janelas dela são pedidas só quando o container de trabalho a deixa de fora.
 *
 * Só os campos que a integridade confere são estreitados. A referência à fonte não: apontar outra raiz
 * ali é MOVER o registro, e isso continua possível.
 */
export const useRecordRootPickers = (
  collection: string | undefined,
  fields: readonly FieldDefinition[],
  values: Record<string, unknown>,
  enabled: boolean,
): RecordRootPickers => {
  const lookup = useVisibilityLookup();
  const { knownRecordsByCollection } = useRecords();

  const sourceRootOf = useCallback((source: string, id: string): string | null => {
    const stamp = stampOf((knownRecordsByCollection[source] ?? []).find((record) => record.id === id));
    return typeof stamp === 'string' && stamp !== '' ? stamp : null;
  }, [knownRecordsByCollection]);

  const derived = collection ? formRootScope(lookup, collection, values, sourceRootOf) : null;
  const rootCollection = derived?.collection ?? null;
  const rootId = derived?.id ?? null;
  // Estável enquanto a raiz é a mesma: cada tecla refaz os valores, e não pode reassinar nada.
  const root = useMemo(
    () => (rootCollection && rootId ? { collection: rootCollection, id: rootId } : null),
    [rootCollection, rootId],
  );

  const scoped = useMemo(
    () => new Map(collection ? sameRootReferences(lookup, collection, fields).map((ref) => [ref.field, ref.collection]) : []),
    [lookup, collection, fields],
  );
  const scopedCollections = useMemo(
    () => (enabled && root ? [...new Set(scoped.values())] : NO_COLLECTIONS),
    [enabled, root, scoped],
  );
  useRootWindows(scopedCollections, root);

  const inRootIds = useMemo(() => {
    const byCollection = new Map<string, Set<string>>();
    if (!root) return byCollection;
    for (const target of new Set(scoped.values())) {
      byCollection.set(target, new Set((knownRecordsByCollection[target] ?? [])
        .filter((record) => stampOf(record) === root.id)
        .map((record) => record.id)));
    }
    return byCollection;
  }, [root, scoped, knownRecordsByCollection]);

  const inRoot = useCallback((field: FieldDefinition, optionValue: string): boolean => {
    const target = scoped.get(field.key);
    if (!root || !target) return true;
    // A escolha já gravada continua visível, mesmo de outra raiz: o registro mostra o que tem, e a
    // gravação é que a recusa — como o `optionsFilter` faz.
    const current = values[field.key];
    if (current === optionValue || (Array.isArray(current) && current.includes(optionValue))) return true;
    return inRootIds.get(target)?.has(optionValue) ?? false;
  }, [root, scoped, values, inRootIds]);

  return useMemo(() => ({ root, inRoot }), [root, inRoot]);
};
