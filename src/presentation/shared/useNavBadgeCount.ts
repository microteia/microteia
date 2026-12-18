import { useCallback, useMemo } from 'react';
import { useNavContributions } from './useUiContributions';
import { navMetadataOf } from './resolveUiContributions';
import { useRecords } from '../../stores/useRecords';
import { useRecordDemand } from '../../stores/useRecordDemand';
import { useExprViewer } from './useExprViewer';
import { evaluateFieldBoolean } from '../../domain/schema/fieldExpression';
import { EMPTY_VIEWER, type ExprViewer } from '../../domain/schema/actionExpression';
import type { UiNavBadge } from '../../domain/schema/ui/uiExtensionPoints';
import type { EntityRecord } from '../../domain/entities';
import {
  navigateReferences, planReferenceNavigation, type ReferenceLookup, type ReferencePlan,
} from '../../domain/schema/referenceScope';
import type { SchemaContext } from '../../domain/schema/pathResolver';
import { collectionPermissionId } from '../../domain/schema/access';
import { useAuthorization } from '../../stores/useAuthorization';
import { useActionReferences } from './useActionReferences';

/** As raízes do escopo do selo que não são campo do registro: `user.id` não é uma referência a navegar. */
const BADGE_SCOPE_ROOTS: ReadonlySet<string> = new Set(['user']);

/** O que o `when` precisa para atravessar uma referência: o plano dos saltos e a memória de onde lê-los. */
export interface BadgeNavigation {
  plan: ReferencePlan;
  lookup: ReferenceLookup;
}

/**
 * O plano de navegação do `when` (#164), ou `null` quando ele não atravessa referência nenhuma — e aí o
 * selo conta como sempre contou, sem custo novo. É o MESMO plano das expressões de Ação: só o nome que a
 * expressão atravessa vira registro, e `responsibleId` lido sozinho continua sendo o id.
 */
export const badgeNavigationPlan = (schema: SchemaContext, badge: UiNavBadge): ReferencePlan | null => {
  const expression = badge.when?.trim();
  return expression ? planReferenceNavigation(schema, badge.collection, [expression], BADGE_SCOPE_ROOTS) : null;
};

export const countBadgeRecords = (
  records: EntityRecord[],
  badge: UiNavBadge,
  viewer: ExprViewer = EMPTY_VIEWER,
  navigation?: BadgeNavigation | null,
): number => {
  const expression = badge.when?.trim();
  if (!expression) return records.length;
  return records.filter((record) => {
    const values = navigation
      ? navigateReferences(record as unknown as Record<string, unknown>, navigation.plan, navigation.lookup)
      : record;
    return evaluateFieldBoolean(expression, { value: null, data: { ...values, user: viewer } });
  }).length;
};

/**
 * O número do selo de um item de menu. Conta os registros já carregados pela assinatura da coleção —
 * o mesmo dado que a listagem enxerga —, então o selo desce sozinho quando alguém tria um registro,
 * sem consulta própria e sem um contador a manter sincronizado.
 *
 * A expressão vê o registro E `user` (quem está olhando), que é o que permite o selo PESSOAL:
 * `not contains(readBy, user.id)` conta o que este usuário ainda não leu, sem que exista contador
 * por usuário em lugar nenhum. Um campo chamado `user` fica sobrescrito no escopo — é o preço de ter
 * o registro na raiz, o mesmo das expressões de Action.
 *
 * Coleção que ninguém descreve devolve zero, e não erro: uma extensão desinstalada deixa para trás
 * um item de menu que some no próximo carregamento, e um selo quebrado nesse intervalo seria pior
 * do que selo nenhum.
 *
 * `shown` é a lista dos selos que quem chama MOSTRA, quando não são os do menu inteiro: o menu do celular
 * tem poucos itens, e contar os que ele não mostra assinaria no telefone coleções que ninguém vê.
 *
 * O `when` que atravessa uma referência (`responsibleId.memberId == user.id`, #164) lê o registro apontado
 * da MEMÓRIA — e por isso a coleção dele também fica assinada, mas só se quem olha pode lê-la: sem a
 * leitura, o salto responde `null`, como nas expressões de Ação, e o selo não vira um jeito de contar o
 * que a pessoa não abriria. O apontado fora da janela assinada também responde `null`: a mesma janela da
 * coleção contada, e o mesmo limite.
 */
export const useNavBadgeCount = (shown?: readonly (UiNavBadge | undefined)[]): ((badge: UiNavBadge | undefined) => number) => {
  const { recordsByCollection } = useRecords();
  const viewer = useExprViewer();
  const { schema, lookup } = useActionReferences();
  const { can } = useAuthorization();
  // O selo conta os registros carregados: as coleções que algum item do menu conta ficam assinadas
  // enquanto o menu existir, que é o tempo todo.
  const navContributions = useNavContributions();
  const badges = useMemo(
    () => (shown ?? navContributions.map((contribution) => navMetadataOf(contribution).badge))
      .filter((badge): badge is UiNavBadge => !!badge),
    [shown, navContributions],
  );
  const badgeCollections = useMemo(() => {
    const crossed = badges.flatMap((badge) => (badgeNavigationPlan(schema, badge)?.levels.flat() ?? [])
      .map((hop) => hop.targetCollection)
      .filter((collection) => can(collectionPermissionId(collection, 'read'))));
    return [...new Set([...badges.map((badge) => badge.collection), ...crossed])];
  }, [badges, schema, can]);
  useRecordDemand(badgeCollections);

  return useCallback(
    (badge) => {
      if (!badge) return 0;
      const plan = badgeNavigationPlan(schema, badge);
      return countBadgeRecords(recordsByCollection[badge.collection] ?? [], badge, viewer, plan ? { plan, lookup } : null);
    },
    [recordsByCollection, viewer, schema, lookup],
  );
};
