import { useMemo } from 'react';
import type { ScreenDefinition } from '../../../domain/entities';
import { screenDataCollection } from '../../../domain/services/screenDataCollection';
import { governingVisibility, readerSeesAll, readMemberVisibility } from '../../../domain/schema/memberVisibility';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useLabel, useT } from '../i18n/useT';

export interface MemberVisibilityNoticeView {
  message: string;
  variant: 'info';
}

/**
 * O aviso de que a lista mostra só o que NOMEIA quem a vê (`memberVisibility`) — ou o que pertence a
 * uma raiz que o nomeia, na tela que herda. Sem ele, a pessoa veria
 * menos registros que o colega ao lado e concluiria que faltam dados — é a lista vazia sem explicação,
 * por outra porta. A declaração é a do documento da COLEÇÃO, o que a regra lê; quem supervisiona não
 * recebe aviso nenhum, porque vê tudo.
 */
export const useMemberVisibilityNotice = (definition: ScreenDefinition | null): MemberVisibilityNoticeView | null => {
  const { getDefinition } = useScreenDefinitions();
  const { effectivePermissions } = useAuthorization();
  const t = useT('core.records');
  const label = useLabel();

  return useMemo(() => {
    if (!definition) return null;
    const collection = screenDataCollection(definition);
    // Numa tela que herda (#66), quem restringe é a raiz: supervisioná-la é ver tudo aqui também.
    const governing = governingVisibility(
      (target) => readMemberVisibility(getDefinition(target)?.memberVisibility),
      collection,
    );
    if (!governing || readerSeesAll(governing.spec, governing.collection, effectivePermissions)) return null;
    // Na que herda (#73), o aviso nomeia a raiz: "nomeiam você" seria falso — o registro não nomeia ninguém.
    if (governing.root) {
      const root = getDefinition(governing.collection);
      return {
        message: t('member-visibility.list.restricted-inherited', { root: root ? label(root.titleSingular).toLowerCase() : governing.collection }),
        variant: 'info',
      };
    }
    return { message: t('member-visibility.list.restricted'), variant: 'info' };
  }, [definition, getDefinition, effectivePermissions, t, label]);
};
