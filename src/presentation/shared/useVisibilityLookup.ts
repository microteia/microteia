import { useMemo } from 'react';
import { useScreenDefinitions } from '../../stores/useScreenDefinitions';
import { readMemberVisibility } from '../../domain/schema/memberVisibility';
import type { MemberVisibilityLookup } from '../../domain/schema/memberVisibility';

/** A declaração de visibilidade de cada coleção, como a regra a lê — a mesma que o `RecordStore` usa. */
export const useVisibilityLookup = (): MemberVisibilityLookup => {
  const { definitions } = useScreenDefinitions();
  return useMemo<MemberVisibilityLookup>(() => {
    const byId = new Map(definitions.map((definition) => [definition.id, readMemberVisibility(definition.memberVisibility)]));
    return (collection) => byId.get(collection) ?? null;
  }, [definitions]);
};
