import type { ScreenDefinition } from '../../domain/entities';
import { parseDynamicTabKey } from '../../shared/constants/dynamicScreenKeys';

export interface OpenTabScreen {
  screen: ScreenDefinition;
  /** Ausente = a lista da tela. */
  recordId?: string;
}

/** A tela cuja aba própria de registro (`recordTabPrefix`) é esta, e o registro que ela abriria. */
export const recordOfOwnTab = (
  tabKey: string,
  screens: readonly ScreenDefinition[],
): { screen: ScreenDefinition; recordId: string } | null => {
  let best: { screen: ScreenDefinition; prefix: string } | null = null;
  for (const screen of screens) {
    const prefix = screen.recordTabPrefix?.trim();
    if (!prefix || !tabKey.startsWith(prefix) || tabKey.length === prefix.length) continue;
    if (!best || prefix.length > best.prefix.length) best = { screen, prefix };
  }
  return best ? { screen: best.screen, recordId: tabKey.slice(best.prefix.length) } : null;
};

/**
 * De que tela, e de que registro, uma aba aberta trata — ou `null` na aba que não é de registro: uma página
 * de administração, um formulário de registro novo (que ainda não existe para ninguém ler).
 */
export const openTabScreen = (tabKey: string, screens: readonly ScreenDefinition[]): OpenTabScreen | null => {
  const dynamic = parseDynamicTabKey(tabKey);
  if (dynamic) {
    if (dynamic.kind === 'new') return null;
    const screen = screens.find((candidate) => candidate.id === dynamic.screenKey);
    if (!screen) return null;
    return dynamic.recordId ? { screen, recordId: dynamic.recordId } : { screen };
  }
  // A extensão que trouxe a própria página para a lista de uma tela: a chave da página é a da tela.
  const list = screens.find((candidate) => candidate.id === tabKey);
  return list ? { screen: list } : recordOfOwnTab(tabKey, screens);
};
