// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/uiExtensionPoints.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { ExtensionPointDefinition } from '../plugin/extensionPoint';

export const UI_PAGE_POINT = 'ui.page';
export const UI_NAV_POINT = 'ui.nav';
export const UI_NAV_GROUP_POINT = 'ui.nav.group';
export const UI_COMMAND_POINT = 'ui.command';
export const UI_RECORD_ACTION_POINT = 'ui.record.action';

export const UI_API_VERSION = '1.0.0';

/**
 * Posição das telas dinâmicas do escritório no menu: entre os cadastros contribuídos pelos
 * módulos (10..90) e a administração (110+), preservando o lugar que ocupavam antes.
 */
export const DYNAMIC_SCREEN_NAV_ORDER = 100;

/**
 * Reabrir, na entrada, as abas da sessão anterior naquele escritório (#15). Escopos `tenant` e `user`:
 * o escritório escolhe o padrão, e a pessoa decide o dela — ela é quem sabe se aquele aparelho é só seu.
 */
export const WORKSPACE_RESTORE_TABS_SETTING = 'workspace.restoreTabs';

/**
 * Uma aba do workspace. `key` casa exatamente; `keyPrefix` casa por prefixo (abas paramétricas
 * como `view-person:123`). O `icon` é uma chave do conjunto curado de `screenIcons` — nunca um
 * componente, para que a metadata continue serializável e viaje até o Marketplace.
 */
export interface UiPageMetadata {
  key: string;
  keyPrefix?: string;
  title: string;
  icon: string;
  fullBleed?: boolean;
  /**
   * A tela INICIAL do espaço de trabalho: a aba aberta quando o escritório entra e nada mais foi
   * aberto. É declaração, e não nome conhecido pelo kernel, porque a tela inicial é de quem a
   * instala — o núcleo abria `dashboard` de cor, e o escritório sem aquela extensão ganhava uma aba
   * vazia. Sem nenhuma declarada, o espaço de trabalho começa sem aba.
   *
   * Vale só para página de chave própria (sem `keyPrefix`) e que a pessoa pode ver. Se mais de uma
   * declarar, abrem todas, na ordem de carga, com a primeira em foco — duas extensões que trazem cada
   * uma a sua tela inicial não podem se anular em silêncio (#14).
   */
  home?: boolean;
  /**
   * `false` = a aba desta página NÃO volta quando o escritório reabre a sessão anterior (#15).
   * Ausente = volta.
   *
   * É para a aba TRANSITÓRIA — o formulário de um registro novo, um clone, um editor aberto a partir de
   * outra tela —, que reaberta vazia só confunde. É declaração da página, e não lista de prefixos no
   * kernel, porque o kernel não sabe que aba é transitória: a decisão casa a aba com a página pelo
   * mesmo `key`/`keyPrefix` que a desenha e lê este campo dela.
   */
  restore?: boolean;
  /**
   * A página foi desenhada também para o CELULAR: cabe numa coluna estreita e funciona com o toque.
   * Ausente = na casca móvel ela não abre; no lugar dela vem o aviso de que só existe na versão completa.
   *
   * É o autor que declara porque só ele sabe: uma página feita para a tela grande abriria cortada, e o
   * kernel não tem como medir isso antes de mostrá-la.
   */
  mobile?: boolean;
/**
 * As PERMISSÕES exigidas para esta contribuição aparecer. Ausente = aparece para todo membro.
 *
 * É uma lista, e basta UMA delas — a mesma pergunta que `canAny` faz. Aqui moravam `requiredRole`
 * (papel global) e `requiresTenantAdmin` (booleano), e as duas obrigavam quem contribui a conhecer
 * os papéis que o produto impunha: uma extensão que quisesse aparecer só para quem cuida do
 * financeiro só tinha "é admin?" para dizer.
 */
  requiredPermissions?: string[];
  /**
   * A tela é do ADMINISTRADOR GLOBAL (`SYSTEM`), não do escritório.
   *
   * É um booleano, e não uma permissão, porque `SYSTEM` não é um perfil: ele existe acima de
   * qualquer escritório — administra todos, e é atribuído antes de o primeiro existir. Uma permissão
   * de escritório não teria onde ser concedida para a tela que gerencia os escritórios.
   */
  requiresSystemAdmin?: boolean;
}

/**
 * O CONTADOR de um item de menu — o selo que diz "há dez coisas te esperando aqui" antes de a tela
 * ser aberta. Declarativo por inteiro: uma contagem de registros de uma coleção, restrita por uma
 * expressão booleana avaliada sobre cada registro.
 *
 * É contagem de REGISTROS, e não de qualquer número que a extensão queira exibir. Isso é limite de
 * propósito: o selo precisa ser calculável sem rodar código da extensão, para valer também para
 * quem não tem código nenhum, e precisa se atualizar sozinho quando os dados mudam — o que só a
 * assinatura da coleção garante.
 */
export interface UiNavBadge {
  /** Coleção contada. Sem tela que a descreva, o selo simplesmente não aparece. */
  collection: string;
  /**
   * Expressão booleana sobre cada registro (campos na raiz), mais `user`. Ausente, conta todos. Desde
   * `NAV_BADGE_NAVIGATE_SINCE_KERNEL` ela atravessa uma referência simples (`responsibleId.memberId`) —
   * a mesma regra das expressões de Ação.
   */
  when?: string;
}

/**
 * O kernel em que o `when` do selo NAVEGA referências (#164). Antes, `responsibleId.memberId` lia um id e
 * o selo contava zero, calado — por isso o pacote que navega e admite kernel anterior é recusado.
 */
export const NAV_BADGE_NAVIGATE_SINCE_KERNEL = '2.186.0';

/**
 * PARA ONDE um item de menu leva — UM destes três, nunca dois.
 *
 * `key` é a chave de uma aba que um `ui.page` desenha (deste pacote, de uma dependência ou do kernel).
 * `screen` é a chave de uma tela DESTE pacote, e abre a lista dela; `screenSourceId` é o id universal
 * de uma tela, e serve para a de uma dependência. Os dois últimos existem porque a aba da lista de uma
 * tela é `dyn:<chave instalada>`, e a chave instalada só se conhece depois da instalação — ela ganha
 * sufixo quando o nome está ocupado. Quem escrevia `key: 'produtos'` ganhava um item que abria uma aba
 * que nenhuma página desenha; quem escrevia `dyn:produtos` ganhava um que quebrava no escritório em que
 * a tela virou `produtos_2`.
 */
export interface UiNavTarget {
  key?: string;
  screen?: string;
  screenSourceId?: string;
}

/**
 * Um termo do filtro inicial de um atalho: a chave de um campo `filterable` da tela e os valores
 * aceitos — as CHAVES das opções, como em toda comparação de estado. Campo de data filtra por
 * intervalo: `key` é o início (`AAAA-MM-DD`), e `<key>:ate` o fim. Ver também `UiNavPresenceFilter`.
 */
export interface UiNavValueFilter {
  key: string;
  values: string[];
  empty?: never;
  viewer?: never;
  from?: never;
  until?: never;
}

/**
 * Um termo de PRESENÇA: `empty: true` abre a lista nos registros em que o campo está vazio, `false`
 * nos em que está preenchido — a fila "a enviar" de um `badge` com `isEmpty(campo)`. Vale
 * para campo `filterable` que não seja arquivo nem caixa de seleção; entra na lista como o filtro
 * "Sem valor" / "Com valor", à vista e removível como os outros.
 */
export interface UiNavPresenceFilter {
  key: string;
  empty: boolean;
  values?: never;
  viewer?: never;
  from?: never;
  until?: never;
}

/**
 * QUEM ESTÁ OLHANDO: abre a lista nos registros cuja referência a `members` (simples ou múltipla) é o
 * membro conectado — o `assigneeId == user.id` do selo. É uma forma própria, e não um `'$user'` em
 * `values`, porque um kernel anterior aceitaria o texto como valor literal e abriria a lista vazia,
 * calado; a forma nova ele recusa.
 *
 * `viewer: { via }` (#164) é a mesma pergunta quando a referência aponta um CADASTRO (`people`) e não
 * `members`: `via` é o campo do cadastro que aponta o membro (`memberId`), e a lista abre nos registros
 * que apontam o registro dele. Objeto, e não `true` com outra chave ao lado, pela mesma razão do
 * `'$user'`: o kernel que só entende `true` recusa a forma em vez de abrir a lista de todos.
 */
export interface UiNavViewerFilter {
  key: string;
  viewer: true | { via: string };
  values?: never;
  empty?: never;
  from?: never;
  until?: never;
}

/**
 * Um DIA RELATIVO a hoje sobre um campo de data — `'today'`, `'today+N'` ou `'today-N'`, em dias
 * inteiros, no fuso do escritório (o mesmo de `today()`). `from` e `until` são as pontas do intervalo,
 * inclusivas, e ao menos uma vem. É resolvido no CLIQUE: o atalho de amanhã abre no dia de amanhã.
 */
export interface UiNavDayFilter {
  key: string;
  from?: string;
  until?: string;
  values?: never;
  empty?: never;
  viewer?: never;
}

export type UiNavFilter = UiNavValueFilter | UiNavPresenceFilter | UiNavViewerFilter | UiNavDayFilter;

/** O kernel que entende o termo de presença. Um anterior recusa o pacote pela forma do filtro. */
export const NAV_FILTER_PRESENCE_SINCE_KERNEL = '2.91.0';

/** O kernel que entende `viewer` e `from` / `until`. Um anterior recusa o pacote pela forma do filtro. */
export const NAV_FILTER_RELATIVE_SINCE_KERNEL = '2.175.0';

/** O kernel que entende `viewer: { via }` — quem olha pelo cadastro que carrega o membro (#164). */
export const NAV_FILTER_VIEWER_VIA_SINCE_KERNEL = '2.185.0';

export interface UiNavMetadata extends UiNavTarget {
  label: string;
  icon: string;
  order: number;
  /** Ver `UiPageMetadata.requiredPermissions`. */
  requiredPermissions?: string[];
  /** Ver `UiPageMetadata.requiresSystemAdmin`. */
  requiresSystemAdmin?: boolean;
  badge?: UiNavBadge;
  /**
   * O filtro com que ESTE atalho abre a lista da tela — o mesmo recado que o painel deixa por
   * `useOpenScreenList`. Entra como filtro comum, à vista e removível: é o ponto de partida da lista,
   * nunca uma restrição escondida. Só vale para alvo `screen` / `screenSourceId`.
   *
   * Existe para o selo e a lista falarem do mesmo recorte: o menu dizia "3 aguardando", e o clique
   * abria a lista inteira.
   */
  filter?: UiNavFilter[];
  /**
   * A `key` de um `ui.nav.group` — deste pacote, de outro ou do kernel. Ausente, ou apontando para um
   * grupo que ninguém declarou neste escritório, o item fica solto no menu, na posição do `order`
   * dele: um item nunca some porque o grupo dele não foi instalado.
   */
  group?: string;
}

/**
 * Um GRUPO da barra lateral — o título sob o qual itens de menu se juntam, e que a pessoa recolhe.
 *
 * O kernel não conhece grupo de negócio nenhum: "Financeiro" ou "Agenda" são declarados por quem traz
 * os itens, e o item escolhe o grupo pela `key`. A `key` é universal, como o `sourceId` de uma tela —
 * duas extensões que declaram a mesma `key` falam do MESMO grupo, e vale o rótulo e a posição da
 * primeira na ordem de carga. É o que deixa uma extensão pôr item no grupo de outra sem depender dela.
 *
 * `order` posiciona o grupo inteiro entre os itens soltos, na mesma régua do `order` deles.
 */
export interface UiNavGroupMetadata {
  key: string;
  label: string;
  order: number;
  /** O grupo começa recolhido para quem nunca o abriu. */
  defaultCollapsed?: boolean;
}

/**
 * O grupo que o kernel declara para as telas de administração do escritório (o cadastro dele,
 * Configurações, Traduções, Auditoria). É conceito do núcleo, não de negócio — e uma extensão que
 * traz a própria tela de administração a põe aqui com `group: ADMIN_NAV_GROUP`.
 */
export const ADMIN_NAV_GROUP = 'admin';

/** O grupo das ferramentas que moldam o escritório: telas, modelos de documento, extensões. */
export const CUSTOMIZATION_NAV_GROUP = 'customization';

/** O grupo do que roda sozinho: automações, scripts, ações, processamento de dados. */
export const AUTOMATION_NAV_GROUP = 'automation';

export interface UiCommandMetadata {
  group: string;
}

/**
 * Uma ação sobre um REGISTRO — o que o cartão da listagem e o cabeçalho do detalhe oferecem ao lado
 * dos dados: copiar link, duplicar, etiquetas, excluir, desvincular.
 *
 * Existe porque essas quatro eram as ÚNICAS ações que o kernel sabia desenhar, escritas em código e
 * ligadas/desligadas por caixa de seleção. Como contribuição, elas passam a ser dado: uma extensão
 * acrescenta a sua, reordena, troca o rótulo — e as embutidas deixam de ser um caso especial.
 *
 * `key` é o nome pelo qual uma tela a habilita (`listActions`). `slot` é o PAPEL que ela ocupa
 * quando mais de um comando disputa o mesmo lugar: `unlink` e `delete` dividem o slot destrutivo, e
 * é o `hiddenWhen` de cada um que decide qual aparece. Ausente, o slot é a própria chave.
 */
export interface UiRecordActionMetadata {
  key: string;
  slot?: string;
  title: string;
  /** Chave do catálogo curado de `screenIcons` — nunca um componente, para a metadata viajar. */
  icon: string;
  danger?: boolean;
  order: number;
  /** Expressão avaliada com o escopo das Actions (`surface`, `relation`, `role`, campos do registro). */
  hiddenWhen?: string;
  /** Ver `UiPageMetadata.requiredPermissions`. */
  requiredPermissions?: string[];
  /**
   * A ação exige a permissão daquela AÇÃO sobre a coleção do registro — `medico.delete` para
   * excluir, `medico.update` para editar. Não é uma permissão fixa porque a coleção só se conhece em
   * runtime: a mesma ação "Excluir" aparece em toda tela, e cada tela é uma coleção diferente.
   */
  requiresRecordPermission?: 'read' | 'create' | 'update' | 'delete';
  /** A ação só faz sentido quando a tela tem etiquetas. */
  requiresTags?: boolean;
}

/**
 * Um WIDGET de uma superfície — um cartão que uma extensão coloca numa tela que ela não escreveu.
 * A superfície é um nome (`dashboard`), não uma tela específica: quem a hospeda declara o nome, e
 * quem contribui não precisa conhecer nada além dele.
 *
 * O widget declara o PADRÃO (vem ligado? que largura?); quem manda de fato é a configuração
 * `<superfície>.widgets`, editada pelo escritório e pelo usuário. Sem valor gravado, o padrão vale —
 * é o que faz uma extensão recém-instalada já aparecer no Dashboard sem ninguém configurar nada.
 */
export interface UiWidgetMetadata {
  surface: string;
  key: string;
  title: string;
  description?: string;
  /** Chave do conjunto curado de `screenIcons` — nunca um componente. */
  icon?: string;
  defaultEnabled?: boolean;
  /** Largura em colunas da grade da superfície (1 a 3). */
  defaultSpan?: number;
  order?: number;
  /** Ver `UiPageMetadata.requiredPermissions`. */
  requiredPermissions?: string[];
}

/**
 * Uma ABA de uma superfície — a faixa de abas de uma tela que quem contribui não escreveu. Mesma
 * ideia do widget, com uma diferença que muda tudo: numa grade todos aparecem juntos, aqui só um
 * aparece por vez, e a escolha é do usuário.
 *
 * A superfície é um NOME (`tenant-settings`), não uma tela: quem a hospeda declara o nome, e quem
 * contribui não precisa conhecer nada além dele. É o que permite uma extensão acrescentar a própria
 * aba às Configurações do Escritório sem que a tela saiba que ela existe.
 *
 * `tabKey` é o sufixo pelo qual a aba é endereçável de fora — um deep link, o ⌘K, um botão de outra
 * tela. Ausente, vale a própria `key`.
 */
export interface UiTabMetadata {
  surface: string;
  key: string;
  title: string;
  description?: string;
  /** Chave do conjunto curado de `screenIcons` — nunca um componente. */
  icon?: string;
  defaultEnabled?: boolean;
  order?: number;
  /** Ver `UiPageMetadata.requiredPermissions`. */
  requiredPermissions?: string[];
  /** A aba também foi desenhada para o celular. Ausente = só aparece no computador. Ver `UiPageMetadata.mobile`. */
  mobile?: boolean;
}

/**
 * Um TRECHO de conteúdo numa região nomeada do shell — o que entra no alto da tela, no rodapé, ao
 * lado do logotipo. Mesma ideia do widget e da aba, com uma diferença que muda o desenho: aqui não
 * há grade nem faixa, há uma FILA horizontal de trechos pequenos, e por isso não há largura.
 *
 * A superfície é um NOME (`top-bar.right`), não um componente: quem a hospeda declara o nome, e quem
 * contribui não precisa conhecer nada além dele. É o que permite uma instalação pôr a própria marca,
 * o próprio aviso ou o próprio atalho no shell sem que o shell saiba que eles existem.
 *
 * O `title` não aparece na tela — ele NOMEIA o trecho na configuração que o liga, desliga e ordena.
 * Sem ele, o escritório veria uma lista de chaves ao decidir o que mostrar no alto da própria tela.
 */
export interface UiSlotMetadata {
  surface: string;
  key: string;
  title: string;
  description?: string;
  /** Chave do conjunto curado de `screenIcons` — nunca um componente. */
  icon?: string;
  defaultEnabled?: boolean;
  order?: number;
  /** Ver `UiPageMetadata.requiredPermissions`. */
  requiredPermissions?: string[];
  /**
   * A Cloud Function sem a qual o trecho não tem o que fazer. Ele só aparece quando alguma extensão
   * instalada a reivindica E o backend dela já está no ar — o mesmo critério da aba de agentes.
   *
   * Pelo NOME da function, e não pelo id da extensão: um trecho do núcleo que depende de um recurso
   * ligado por extensão não pode nomear o pacote, e um pacote bifurcado continua funcionando.
   */
  requiresFunction?: string;
  /**
   * O painel do dock cabe no CELULAR: lá ele é uma tela inteira, aberta pela barra de baixo (o primeiro) ou
   * por "Mais" (os outros). Só vale em `dock.right` — as outras regiões não existem na casca móvel. Ausente,
   * o painel só aparece na versão completa, como a página sem `mobile`.
   */
  mobile?: boolean;
  /** O título onde o espaço é curto — hoje, a barra de baixo do celular. Ausente = `title`. */
  shortTitle?: string;
}

/**
 * O que um item de menu FAZ quando alguém o escolhe. É uma união fechada, e é fechada de propósito:
 * um item de menu que pudesse executar qualquer coisa exigiria código, e código é privilégio de
 * primeira parte — o menu deixaria de estar ao alcance de quem só declara.
 *
 * `openTab` abre uma tela do workspace pela chave dela (`tabKey`) ou a lista de uma tela de dados
 * (`screen` / `screenSourceId`, ver `UiNavTarget`); `url` abre um endereço, que é o que uma instalação
 * precisa para ligar o próprio intranet, o próprio suporte, o próprio manual.
 */
export type UiMenuAction =
  | { kind: 'openTab'; tabKey?: string; screen?: string; screenSourceId?: string }
  | { kind: 'url'; href: string; newTab?: boolean };

/**
 * Um ITEM de um menu — a linha que se escolhe no menu do usuário, e amanhã em qualquer outro menu
 * que o shell hospede.
 *
 * Existe porque o menu do usuário era oito linhas escritas à mão no shell, cada uma com a permissão
 * dela e a CHAVE DE PÁGINA DE OUTRO PLUGIN embutida: o kernel sabia que existiam `screen-builder`,
 * `data-processor` e `marketplace`, e desinstalar qualquer um deles deixaria a linha lá, abrindo uma
 * aba que ninguém sabe renderizar. Como contribuição, cada item vive no plugin que é dono da tela —
 * e some junto com ele.
 *
 * `group` separa os itens por divisor. Ausente, o item entra no grupo padrão.
 */
export interface UiMenuItemMetadata {
  surface: string;
  key: string;
  title: string;
  /** Chave do conjunto curado de `screenIcons` — nunca um componente. */
  icon?: string;
  group?: string;
  order?: number;
  /** O item é destrutivo — sair, revogar, apagar. Muda só a cor. */
  danger?: boolean;
  defaultEnabled?: boolean;
  /** Ver `UiPageMetadata.requiredPermissions`. */
  requiredPermissions?: string[];
  /** Ver `UiPageMetadata.requiresSystemAdmin`. */
  requiresSystemAdmin?: boolean;
  action: UiMenuAction;
}

/**
 * As regiões do shell que hospedam trechos, pelo nome. Ficam em constante — e não soltas em cada
 * componente — porque são CONTRATO: é por este nome que uma extensão alcança o alto da tela, e um
 * nome digitado errado nos dois lados não falha em lugar nenhum, simplesmente não aparece.
 */
export const WORKSPACE_SLOT_SURFACES = {
  sidebarHeader: 'sidebar.header',
  sidebarFooter: 'sidebar.footer',
  topBarLeft: 'top-bar.left',
  topBarRight: 'top-bar.right',
  statusBarLeft: 'status-bar.left',
  statusBarRight: 'status-bar.right',
  /**
   * O painel FIXADO à direita do espaço de trabalho — ao lado das abas, não dentro delas. Ao contrário
   * das outras regiões, que desenham uma fileira de trechos pequenos, esta mostra UM trecho por vez,
   * na altura toda, e o shell põe um botão para cada um na barra do topo. É o lugar do que acompanha
   * o trabalho em vez de ser o trabalho: uma conversa, notas, ajuda.
   */
  dockRight: 'dock.right',
} as const;

/**
 * Desde quando o kernel desenha o dock (`dock.right`) e respeita `requiresFunction` num trecho. Um
 * kernel anterior INSTALA o pacote e simplesmente não mostra nada — o trecho num nome que nenhuma
 * região desenha, ou visível sem a function no ar. Por isso o portão do pacote exige a faixa.
 */
export const SLOT_DOCK_SINCE_KERNEL = '2.129.0';

/**
 * O primeiro kernel que mostra um painel do dock no celular. Um anterior ignora a chave e o painel segue só
 * na versão completa — por isso não há portão no pacote, como em `MOBILE_SINCE_KERNEL`.
 */
export const SLOT_MOBILE_SINCE_KERNEL = '2.180.0';

/**
 * A tela inicial do CELULAR: os widgets (`ui.widget`) desta superfície aparecem acima da lista de telas, um por
 * linha — a largura declarada não vale lá. É do kernel, e não de uma extensão, porque a casca do celular é.
 */
export const MOBILE_HOME_SURFACE = 'mobile.home';

/** O primeiro kernel que a desenha. Um anterior instala o pacote e não mostra o widget, sem portão. */
export const MOBILE_HOME_SINCE_KERNEL = '2.181.0';

/**
 * A partir de qual `KERNEL_VERSION` a view pergunta em que casca está (`useWorkspaceDevice`, de
 * `@microteia/data`). Num kernel anterior o import não existe e a view não abre.
 */
export const WORKSPACE_DEVICE_SINCE_KERNEL = '2.183.0';

/** Por quanto tempo o número de um relatório vale ali antes de ser buscado de novo, quando a pessoa volta a olhar. */
export const MOBILE_HOME_FRESH_MINUTES = 5;

/** A configuração que liga, desliga e ordena os widgets dela (a chave que `surfaceLayoutProperty` deduziria). */
export const MOBILE_HOME_WIDGETS_SETTING = `${MOBILE_HOME_SURFACE}.widgets`;

/**
 * As regiões da TELA DE ENTRADA. Estão separadas das do workspace porque vivem sob outra regra: ali
 * não há escritório, não há configuração e não há permissão — o que aparece é o que foi declarado, e
 * um trecho não pode depender de nada que só exista depois de alguém entrar.
 */
export const LOGIN_SLOT_SURFACES = {
  header: 'login.header',
  footer: 'login.footer',
} as const;

/** O menu que se abre no rodapé da barra lateral, sob o nome de quem está conectado. */
export const USER_MENU_SURFACE = 'user-menu';

/**
 * A faixa de abas do DETALHE de um registro, uma por tela. O endereço é o `sourceId` da tela, e não a
 * chave instalada: a chave pode ser desambiguada na instalação, o `sourceId` não muda — e é ele que
 * permite a uma extensão pendurar uma aba na tela de OUTRA (Prazos dentro do Processo).
 */
export const RECORD_SURFACE_PREFIX = 'record:';

export const recordSurface = (screenSourceId: string): string => `${RECORD_SURFACE_PREFIX}${screenSourceId}`;

/**
 * O `sourceId` endereçado por uma superfície de registro. `null` quando a superfície não é de
 * registro; `''` quando é, mas não diz de qual tela — o caso que o portão do pacote recusa.
 */
export const recordSurfaceSourceId = (surface: string): string | null =>
  surface.startsWith(RECORD_SURFACE_PREFIX) ? surface.slice(RECORD_SURFACE_PREFIX.length).trim() : null;

/**
 * O que uma aba `impl: code` de uma superfície de registro recebe por props. `record` é o documento
 * como está gravado, e chega de novo quando ele muda; `collection` é onde os dados da tela vivem
 * (respeita `dataCollection`).
 */
export interface RecordTabProps {
  recordId: string;
  record: Record<string, unknown>;
  collection: string;
  screenSourceId: string;
}

export const UI_SLOT_POINT = 'ui.slot';
export const UI_MENU_POINT = 'ui.menu';

export const UI_WIDGET_POINT = 'ui.widget';
export const UI_SETTINGS_POINT = 'ui.settings';
export const UI_TAB_POINT = 'ui.tab';

export const UI_EXTENSION_POINTS: ExtensionPointDefinition[] = [
  {
    id: UI_PAGE_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.page',
    description: '@core.ui/point.page.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: ['code', 'widget'],
    implRequired: true,
    multiple: true,
  },
  {
    id: UI_NAV_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.nav',
    description: '@core.ui/point.nav.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: [],
    implRequired: false,
    multiple: true,
  },
  {
    id: UI_NAV_GROUP_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.nav-group',
    description: '@core.ui/point.nav-group.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: [],
    implRequired: false,
    multiple: true,
  },
  {
    id: UI_RECORD_ACTION_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.record-action',
    description: '@core.ui/point.record-action.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: ['code'],
    implRequired: true,
    multiple: true,
  },
  {
    id: UI_COMMAND_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.command',
    description: '@core.ui/point.command.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: ['code'],
    implRequired: true,
    multiple: true,
  },
  {
    id: UI_WIDGET_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.widget',
    description: '@core.ui/point.widget.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: ['code', 'widget'],
    implRequired: true,
    multiple: true,
  },
  {
    id: UI_SETTINGS_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.settings',
    description: '@core.ui/point.settings.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: [],
    implRequired: false,
    multiple: true,
  },
  {
    id: UI_TAB_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.tab',
    description: '@core.ui/point.tab.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: ['code', 'widget'],
    implRequired: true,
    multiple: true,
  },
  {
    id: UI_SLOT_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.slot',
    description: '@core.ui/point.slot.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: ['code', 'widget'],
    implRequired: true,
    multiple: true,
  },
  {
    id: UI_MENU_POINT,
    apiVersion: UI_API_VERSION,
    title: '@core.ui/point.menu',
    description: '@core.ui/point.menu.description',
    ownerPluginId: 'core.ui',
    allowedImplKinds: [],
    implRequired: false,
    multiple: true,
  },
];
