// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/mobileActions.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/ui/mobileActions.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { headerActionsByKey } from '../recordHeaderActions';
import type { MobileScreenDeclaration, MobileScreenIssue } from './mobileScreen';

/**
 * Os comandos do sistema que o celular não oferece. Duplicar termina num formulário, que lá não existe;
 * excluir e desvincular são o toque errado que não tem volta.
 */
export const MOBILE_EXCLUDED_COMMANDS: readonly string[] = ['clone', 'delete', 'unlink'];

/** O mínimo de uma Action (`ActionDefinition`) que o celular precisa ler. */
export interface MobileActionLike {
  id: string;
  key: string;
  command?: string | null;
  enabled?: boolean;
}

export interface MobileActionScreen {
  viewActionIds?: readonly string[] | null;
  mobile?: Pick<MobileScreenDeclaration, 'actions'> | null;
}

const runsOnPhone = (action: MobileActionLike): boolean =>
  action.enabled !== false && !(action.command && MOBILE_EXCLUDED_COMMANDS.includes(action.command));

/** As ações que a tela PODE oferecer no celular — é a lista de onde o escritório escolhe. */
export const mobileOfferableActions = <T extends MobileActionLike>(screen: MobileActionScreen, actions: readonly T[]): T[] =>
  [...headerActionsByKey(screen, actions).values()].filter(runsOnPhone);

/**
 * As ações do registro aberto no celular: as declaradas, na ordem da declaração, ou todas. A chave que ficou
 * para trás — a ação saiu da tela — simplesmente some.
 */
export const mobileRecordActions = <T extends MobileActionLike>(screen: MobileActionScreen, actions: readonly T[]): T[] => {
  const offerable = mobileOfferableActions(screen, actions);
  const declared = screen.mobile?.actions;
  if (!declared) return offerable;
  const byKey = new Map(offerable.map((action) => [action.key, action]));
  return declared.flatMap((key) => byKey.get(key) ?? []);
};

/** As chaves declaradas que não virariam botão, cada uma com o motivo. */
export const mobileActionIssues = (
  screen: MobileActionScreen,
  actions: readonly MobileActionLike[],
  where = 'mobile',
): MobileScreenIssue[] => {
  const attached = headerActionsByKey(screen, actions);
  return (screen.mobile?.actions ?? []).flatMap((key, index): MobileScreenIssue[] => {
    const action = attached.get(key);
    const messageParams = { where: `${where}.actions[${index}]`, action: key };
    if (!action) return [{ message: '@core.records/mobile.issue.action-unknown', messageParams }];
    return runsOnPhone(action) ? [] : [{ message: '@core.records/mobile.issue.action-excluded', messageParams }];
  });
};
