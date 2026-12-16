import type { ScreenDefinition } from '../../../../domain/entities';
import type { QualifiedContribution } from '../../../../domain/schema/plugin/contribution';
import { parseRecordLinkTabKey } from '../../../../domain/schema/recordLink';
import { screenDataCollection } from '../../../../domain/services/screenDataCollection';
import { buildListTabKey, buildViewTabKey, parseDynamicTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import { pageMetadataOf, resolvePageContribution } from '../../../shared/resolveUiContributions';

/** O que o celular desenha para uma aba do espaço de trabalho. */
export type MobileTarget =
  /** A página declarou que cabe no celular (`mobile: true`): é ela mesma, como no computador. */
  | { kind: 'page' }
  | { kind: 'list' }
  | { kind: 'record' }
  /** A mesma coisa tem outro endereço aqui — a leitura genérica do registro que outra aba editaria. */
  | { kind: 'redirect'; tabKey: string }
  /** Só existe na versão completa: um formulário de registro novo, uma tela de administração. */
  | { kind: 'unavailable' };

/** A tela cuja aba própria de registro (`recordTabPrefix`) é esta, e o registro que ela abriria. */
const recordOfOwnTab = (tabKey: string, screens: readonly ScreenDefinition[]): string | null => {
  let best: { screen: ScreenDefinition; prefix: string } | null = null;
  for (const screen of screens) {
    const prefix = screen.recordTabPrefix?.trim();
    if (!prefix || !tabKey.startsWith(prefix) || tabKey.length === prefix.length) continue;
    if (!best || prefix.length > best.prefix.length) best = { screen, prefix };
  }
  return best ? buildViewTabKey(best.screen.id, tabKey.slice(best.prefix.length)) : null;
};

/**
 * Traduz uma aba para o celular. A página que se declarou pronta vem PRIMEIRO, inclusive sobre a lista e o
 * registro genéricos: a extensão que desenhou a própria tela para o telefone não pode perdê-la para a
 * nossa. Sem isso, o registro de qualquer tela abre na leitura genérica — a extensão que só tem editor de
 * computador continua legível, em vez de virar um aviso de "não disponível".
 */
export const resolveMobileTarget = (
  tabKey: string,
  pages: QualifiedContribution[],
  screens: readonly ScreenDefinition[],
): MobileTarget => {
  const link = parseRecordLinkTabKey(tabKey);
  if (link) {
    const screen = screens.find((definition) => screenDataCollection(definition) === link.collection);
    if (!screen) return { kind: 'unavailable' };
    const own = screen.recordTabPrefix?.trim();
    return { kind: 'redirect', tabKey: own ? `${own}${link.recordId}` : buildViewTabKey(screen.id, link.recordId) };
  }

  const page = resolvePageContribution(pages, tabKey);
  if (page && pageMetadataOf(page).mobile === true) return { kind: 'page' };

  const dynamic = parseDynamicTabKey(tabKey);
  if (dynamic?.kind === 'list') return { kind: 'list' };
  if (dynamic?.kind === 'view') return { kind: 'record' };
  if (dynamic) return { kind: 'unavailable' };

  // A extensão que trouxe a própria página para a lista de uma tela (a chave da página É a da tela).
  if (screens.some((screen) => screen.id === tabKey)) return { kind: 'redirect', tabKey: buildListTabKey(tabKey) };

  const own = recordOfOwnTab(tabKey, screens);
  return own ? { kind: 'redirect', tabKey: own } : { kind: 'unavailable' };
};
