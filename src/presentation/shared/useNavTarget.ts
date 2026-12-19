import { useCallback, useMemo, useRef } from 'react';
import type { ScreenDefinition } from '../../domain/entities';
import type { UiMenuAction, UiNavFilter, UiNavTarget, UiPageMetadata } from '../../domain/schema/ui/uiExtensionPoints';
import { setNavigationIntent } from '../../infrastructure/navigation/navigationIntent';
import { navFilterTokens, type NavFilterContext } from '../../domain/usecases/plugins/navFilters';
import { ambientInstant, ambientTimeZone } from '../../domain/schema/clockGate';
import { dayInTimeZone } from '../../domain/schema/i18n/timeZone';
import { screenReadPermission } from '../../domain/services/screenDataCollection';
import { buildListTabKey } from '../../shared/constants/dynamicScreenKeys';
import { useAuthorization } from '../../stores/useAuthorization';
import { useWorkspace } from '../../stores/useWorkspace';
import { useScreenDefinitions } from '../../stores/useScreenDefinitions';
import { usePageContributions } from './useUiContributions';
import { useExprViewer } from './useExprViewer';
import { useViewerLinks, viewerLinkTerms } from './useViewerLinks';
import { useNotification } from '../../stores/useNotification';
import { useLabel, useT } from './i18n/useT';

export interface ResolvedNavTarget {
  tabKey: string;
  /** A tela, quando o alvo é uma — é por ela que se pergunta se a pessoa pode ler a lista. */
  screen?: ScreenDefinition;
}

/** O alvo de uma ação `openTab` do `ui.menu`, na mesma forma do `ui.nav` — `tabKey` é a `key` dele. */
export const menuActionTarget = (action: Extract<UiMenuAction, { kind: 'openTab' }>): UiNavTarget => ({
  key: action.tabKey,
  screen: action.screen,
  screenSourceId: action.screenSourceId,
});

/**
 * A aba que um item de menu abre, ou `null` quando ele não leva a lugar nenhum NESTE escritório.
 *
 * `screenSourceId` é procurado entre as telas que o escritório tem de fato, e é isso que faz o item
 * sobreviver à desambiguação: a chave instalada pode ser `produtos_2`, o `sourceId` não muda. Uma
 * tela desligada ou ausente não abre nada — extensão desinstalada não vira aba morta.
 *
 * Quando a extensão traz a PRÓPRIA página com a chave da tela, é ela que abre, pela mesma razão de
 * `useOpenScreenList`: a genérica seria uma segunda aba da mesma tela, com outra cara.
 *
 * `screen` só chega aqui quando a carga não o traduziu (`withResolvedNavScreens`) — a tela não está
 * no pacote, e não há o que abrir.
 */
export const resolveNavTarget = (
  target: UiNavTarget,
  screens: ScreenDefinition[],
  pageKeys: ReadonlySet<string>,
): ResolvedNavTarget | null => {
  if (target.key) return { tabKey: target.key };
  if (!target.screenSourceId) return null;
  const screen = screens.find((definition) => (definition.sourceId ?? definition.id) === target.screenSourceId);
  if (!screen) return null;
  return { tabKey: pageKeys.has(screen.id) ? screen.id : buildListTabKey(screen.id), screen };
};

/**
 * Um item de menu pronto para abrir: a aba e, quando ele declara `filter`, o recado para a lista.
 * O recado é endereçado à tela RESOLVIDA, pela mesma razão de `useOpenScreenList` — a chave
 * instalada só se conhece aqui.
 *
 * O recado leva os TERMOS, e não os tokens: `viewer` e `from` / `until` dependem de quem olha e de
 * que dia é, e o item é resolvido quando o menu se desenha — um token calculado ali abriria, depois da
 * meia-noite, a lista no dia de ontem. Quem traduz é `entryTokens`, no clique.
 */
export interface NavEntry {
  tabKey: string;
  intent?: { screenKey: string; filter: UiNavFilter[] };
}

/** O filtro só acompanha o item que abre a lista de uma tela — uma página não tem a quem entregá-lo. */
export const navEntryOf = (target: { filter?: UiNavFilter[] }, resolved: ResolvedNavTarget): NavEntry =>
  resolved.screen && target.filter && target.filter.length > 0
    ? { tabKey: resolved.tabKey, intent: { screenKey: resolved.screen.id, filter: target.filter } }
    : { tabKey: resolved.tabKey };

/**
 * Os tokens do recado na forma da lista (`navFilterTokens`): o termo de presença vira o filtro
 * "Sem valor" / "Com valor" da tela, e os relativos viram o id de quem olha e as datas do dia.
 */
export const entryTokens = (
  intent: NonNullable<NavEntry['intent']>,
  context: NavFilterContext,
): { key: string; values: string[] }[] => navFilterTokens(intent.filter, context);

/**
 * O resolvedor que o shell usa, com a permissão já conferida: o alvo que é a lista de uma tela que
 * esta pessoa não pode LER também volta `null`, como o item automático da barra lateral.
 */
export const useNavEntryResolver = (): ((target: UiNavTarget & { filter?: UiNavFilter[] }) => NavEntry | null) => {
  const { dynamicScreens } = useScreenDefinitions();
  const pages = usePageContributions();
  const { can } = useAuthorization();

  const pageKeys = useMemo(
    () => new Set(pages.map((page) => (page.metadata as unknown as UiPageMetadata).key).filter(Boolean)),
    [pages],
  );

  return useCallback(
    (target) => {
      const resolved = resolveNavTarget(target, dynamicScreens, pageKeys);
      if (!resolved) return null;
      if (resolved.screen && !can(screenReadPermission(resolved.screen))) return null;
      return navEntryOf(target, resolved);
    },
    [dynamicScreens, pageKeys, can],
  );
};

/** Só a aba — para quem pergunta se o item leva a algum lugar. Ver `useNavEntryResolver`. */
export const useNavTargetResolver = (): ((target: UiNavTarget) => string | null) => {
  const resolveEntry = useNavEntryResolver();
  return useCallback((target) => resolveEntry(target)?.tabKey ?? null, [resolveEntry]);
};

/**
 * Abre um item de menu. O recado vai ANTES da aba: a lista que ainda vai montar o consome, e a que
 * já está aberta o recebe pela assinatura — clicar de novo no atalho traz o recorte de volta.
 *
 * O dia é o do escritório (`ambientTimeZone`, o mesmo fuso de `today()` no selo), lido AQUI, no
 * clique, para o atalho e o selo falarem do mesmo dia.
 *
 * O termo `viewer: { via }` (#164) espera a consulta ao cadastro, e só então a aba abre: aberta antes, a
 * lista leria a coleção inteira para jogar fora. Sem ele, o clique continua imediato. Do clique que ainda
 * esperava quando outro veio, a resposta é descartada — o último atalho é o que a pessoa quer. O registro
 * de quem olha que não foi achado abre a lista sem aquele termo, e com o aviso: o vazio calado diria
 * "você não tem nada", e a lista de todos sem aviso diria que tudo é dele.
 */
export const useOpenNavEntry = (): ((entry: NavEntry) => void) => {
  const { openTab } = useWorkspace();
  const viewer = useExprViewer();
  const { dynamicScreens } = useScreenDefinitions();
  const resolveLinks = useViewerLinks();
  const { notify } = useNotification();
  const t = useT('core.workspace');
  const label = useLabel();
  const clickSeq = useRef(0);

  return useCallback((entry) => {
    clickSeq.current += 1;
    const click = clickSeq.current;
    const intent = entry.intent;
    const open = (viewerLinks?: Record<string, string[]>): void => {
      if (intent) {
        const today = dayInTimeZone(ambientInstant(), ambientTimeZone());
        const tokens = entryTokens(intent, { viewerId: viewer.id, today, viewerLinks });
        if (tokens.length > 0) setNavigationIntent(intent.screenKey, tokens);
      }
      openTab(entry.tabKey);
    };

    const listScreen = intent ? dynamicScreens.find((screen) => screen.id === intent.screenKey) : undefined;
    const terms = intent ? viewerLinkTerms(intent.filter, listScreen, dynamicScreens, viewer.id) : [];
    // Sem cadastro achado, o aviso nomeia o CAMPO como a pessoa o vê, e não a chave dele (#172).
    const termName = (term: (typeof terms)[number]): string => {
      if (term.register) return label(term.register.titlePlural);
      const field = listScreen?.fields.find((candidate) => candidate.key === term.termKey);
      return field ? label(field.listLabel || field.label) : term.termKey;
    };
    if (terms.length === 0) {
      open();
      return;
    }
    void resolveLinks(terms, viewer.id).then((links) => {
      if (click !== clickSeq.current) return;
      for (const term of terms) {
        if ((links[term.termKey] ?? []).length > 0) continue;
        notify(t('nav.viewer.unlinked', { screen: termName(term) }), 'warning');
      }
      open(links);
    });
  }, [openTab, viewer.id, dynamicScreens, resolveLinks, notify, t, label]);
};
