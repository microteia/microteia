import type { OptionsFilterSpec } from '../schema/optionsFilter';
import type { QualifiedContribution } from '../schema/plugin/contribution';
import type { PortalFieldInput } from '../schema/portalFieldInput';
import type { PortalFieldReference } from '../schema/portal';
import type { PortalTemplate } from '../schema/ui/portalTemplate';
import type { PortalWidgetSpec } from '../schema/ui/portalWidget';
import type {
  PortalIdentityProvider,
  PortalRequiredClaim,
  PortalSignInSettings,
  PortalVerifiedIdentity,
} from '../schema/portalIdentity';
import type { PortalSubjectRole } from '../schema/portalRole';
import type { QueryOrderBy } from '../schema/querySpec';
import { listOrderComparator } from '../schema/ui/listOrder';

/** Um escritório em que a pessoa é convidada do portal. */
export interface PortalMembership {
  tenantId: string;
  tenantName: string;
  /** O idioma de quem convidou — vale antes de haver contexto, e nas telas de erro. */
  locale?: string;
}

/** Uma tela exposta, como o portal a recebe: só os campos expostos, com os rótulos já traduzidos. */
export interface PortalScreenInfo {
  id: string;
  collection: string;
  /**
   * Lida por TODO convidado do escritório (`subject: 'public'`): os registros vêm de outra consulta e
   * são só de leitura. Ausente num contexto guardado antes dela — e então a tela é lida como as outras.
   */
  public?: boolean;
  titleSingular: string;
  titlePlural: string;
  /** A frase do registro novo (`titleNew`), já no idioma do convidado. Ausente, "Novo: <singular>". */
  titleNew?: string;
  /** O campo de título, quando exposto. Ver `portalRecordDisplayTitle`. */
  titleFieldKey?: string;
  icon: string;
  documents: boolean;
  /** A tela registra no servidor cada abertura de registro do convidado (`portal.trackViews`). */
  trackViews: boolean;
  /** A tela oferece ações do escritório no registro aberto (`portal.actions`): os botões vêm do servidor. */
  actions: boolean;
  /** O convidado anexa documentos aqui, escolhendo o tipo entre estes — nunca criando um. */
  uploads: { types: Array<{ key: string; label: string }> } | null;
  /** A tela-pai no portal: os registros desta aparecem DENTRO dos dela, e não soltos no menu. */
  parent: { collection: string } | null;
  fields: PortalFieldInfo[];
  /** O convidado cria registros desta tela: o que ele preenche, e a que o novo se vincula. */
  create: {
    fields: PortalFieldInfo[];
    link: { collection: string; label: string };
    /** Só em alguns pais (`create.when`): quais, quem diz é o servidor. Ausente, em todo pai que ele vê. */
    conditional?: boolean;
  } | null;
  /** O convidado altera estes campos — dos que ele vê —, e só no que criou quando `onlyOwn`. */
  edit: { fields: PortalFieldInfo[]; onlyOwn: boolean } | null;
  /**
   * O desenho declarado da tela (`portal.template`), como o servidor o deixa sair: só o exposto, com
   * o texto já no idioma do convidado. Ausente — e num contexto guardado antes dele —, o padrão.
   */
  template?: PortalTemplate | null;
  /**
   * A ordem que a tela declara (`listOrder`), como o servidor a deixa sair: só chave de campo exposto
   * ou `updatedAt` — a projeção não guarda o cadastro. Ausente, a ordem da projeção: a alteração mais
   * recente primeiro.
   */
  listOrder?: QueryOrderBy[] | null;
}

/**
 * Os registros do portal na ordem que a tela declara. A projeção guarda os campos em `data`, e só a
 * alteração (`updatedAt`) entre os carimbos; sem ordem declarada, a lista fica como chegou.
 */
export const orderPortalRecords = (records: readonly PortalRecord[], order: readonly QueryOrderBy[] | null | undefined): PortalRecord[] => {
  const compare = listOrderComparator<PortalRecord>(
    order ?? [],
    (record, path) => (path === 'updatedAt' ? record.updatedAt : path === 'createdAt' ? undefined : record.data[path]),
  );
  return compare ? [...records].sort(compare) : [...records];
};

/** Um campo como o portal o recebe; nos preenchíveis, com a máscara e a busca externa já resolvidas. */
export interface PortalFieldInfo extends PortalFieldInput {
  key: string;
  label: string;
  type?: string;
  /**
   * Exposto, mas fora do desenho PADRÃO — a grade de campos e o resumo (`visibleIn` sem `portal`). O nó
   * `field` de um `portal.template` que o nomeie ainda o desenha.
   */
  hidden?: true;
  required?: boolean;
  /** As do campo e as da lista do escritório; a cor é token do tema ou hex, e só existe quando há. */
  options?: Array<{ key: string; label: string; color?: string }>;
  /** A referência que o convidado escolhe entre os registros que vê desta tela — não digita o id. */
  reference?: PortalFieldReference;
  /**
   * O filtro das opções, só quando o formulário do portal consegue respondê-lo: o servidor não manda o
   * que compara com campo de fora do formulário, nem o que lê da opção um campo que o convidado não vê.
   */
  optionsFilter?: OptionsFilterSpec;
}

/**
 * Um botão do registro aberto no portal — uma ação do escritório, já no idioma do convidado. O estado é o
 * do registro AGORA, avaliado pelo servidor sobre o registro inteiro: o convidado não vê as condições.
 */
export interface PortalRecordAction {
  id: string;
  title: string;
  icon: string;
  /** A pergunta antes de executar — `null` quando a ação dispara direto. */
  confirmMessage: string | null;
  danger: boolean;
  disabled: boolean;
}

/** O desfecho de uma ação do portal: só o status do fluxo, e os botões refeitos depois dele. */
export interface PortalActionOutcome {
  status: { code: 'SUCCESS' | 'WARNING' | 'ERROR'; message: string };
  actions: PortalRecordAction[];
}

/** Um registro a que o novo pode se vincular — dos que o convidado já enxerga. */
export interface PortalLinkOption {
  recordId: string;
  label: string;
  /** O que a projeção expõe do registro — é por onde o filtro de opções o compara. */
  data?: Record<string, unknown>;
}

/** Uma tela de EXTENSÃO para o portal, entregue pelo servidor só se o escritório confia no código. */
export interface PortalViewInfo {
  pluginId: string;
  /** A view em `views` — o código. */
  viewKey: string;
  surface: 'list' | 'detail' | 'page' | 'widget' | 'home' | 'layout';
  collection?: string;
  /** A entrada no menu ou na home (`page`, `widget`). */
  key?: string;
  title?: string;
  icon?: string;
  order?: number;
  source: string;
}

/** Uma entrada do menu do portal: uma tela de topo, ou uma página de extensão. */
export interface PortalMenuEntry {
  id: string;
  kind: 'screen' | 'page';
  title: string;
  icon: string;
  collection?: string;
  pluginId?: string;
  viewKey?: string;
  /** A página DECLARADA: a árvore já filtrada pelo servidor, com o texto no idioma do convidado. */
  spec?: PortalWidgetSpec;
}

export interface PortalHome {
  /** As boas-vindas que o escritório escreveu — vazio = a frase padrão. */
  welcome: string;
  /** O menu, já na ordem do escritório e sem o que ele escondeu. */
  menu: PortalMenuEntry[];
  /**
   * Os cartões: a view de uma extensão (`viewKey`), ou a árvore declarada (`spec`), já filtrada pelo
   * servidor — só o exposto, com o texto no idioma do convidado.
   */
  widgets: Array<{ id: string; title: string; pluginId: string; viewKey?: string; spec?: PortalWidgetSpec }>;
  view: { pluginId: string; viewKey: string } | null;
  /** A casca: `sidebar`, `top`, ou a de uma extensão. Ausente num contexto guardado antes dela. */
  layout?: { id: string; pluginId?: string; viewKey?: string };
}

export interface PortalContext {
  /** O idioma escolhido para este convidado (dele ou do escritório); vazio = o do navegador. */
  locale: string;
  /** O fuso do escritório — é nele que o portal diz que dia é. Ausente num contexto anterior a ele. */
  timeZone?: string;
  tenantName: string;
  logoURL: string | null;
  screens: PortalScreenInfo[];
  views: PortalViewInfo[];
  /** Os textos das extensões que trazem view — o catálogo do escritório não chega ao portal. */
  bundles: Array<{ locale: string; namespace: string; messages: Record<string, string> }>;
  /** Os temas das extensões ligadas — o convidado não lê as extensões instaladas. */
  themes?: QualifiedContribution[];
  home: PortalHome;
  /** O nome, já no idioma do convidado, dos tipos de documento declarados por extensão — chave → nome. */
  documentTypeLabels?: Record<string, string>;
  /** O escritório atende por conversa: o convidado tem números vinculados a ver. */
  conversations?: boolean;
}

/**
 * Quantos registros de cada tela o portal assina — os atualizados mais recentemente. A contagem de um
 * widget declarado que alcança a janela cheia é um piso, e diz isso ("200+").
 */
export const PORTAL_RECORDS_WINDOW = 200;

/** A PROJEÇÃO de um registro — o que saiu do escritório para o convidado, e nada além. */
export interface PortalRecord {
  /** O id da projeção, que é o que endereça os documentos dela. */
  id: string;
  collection: string;
  recordId: string;
  screenId: string;
  title: string;
  data: Record<string, unknown>;
  labels: Record<string, string>;
  /** O registro-pai no portal (`colecao/id`) — o prestador de uma nota. */
  parentKeys: string[];
  /** A condição do escritório deixava alterar quando o registro foi gravado. Quem decide é o servidor. */
  editable: boolean;
  /** O convidado que o criou pelo portal — vazio quando nasceu no escritório. */
  portalOwner: string | null;
  updatedAt: Date | null;
}

/**
 * O convidado vê o botão de alterar este registro. É só o DESENHO: a condição foi avaliada quando o
 * registro foi gravado, e a callable confere tudo de novo — o que vale é a resposta dela.
 */
export const canEditPortalRecord = (
  screen: Pick<PortalScreenInfo, 'edit'> | null | undefined,
  record: Pick<PortalRecord, 'editable' | 'portalOwner'>,
  userId: string | null,
): boolean =>
  !!screen?.edit && record.editable && (!screen.edit.onlyOwn || (!!userId && record.portalOwner === userId));

/**
 * O título do registro como o convidado o lê (#55). A projeção guarda o VALOR do campo de título, e de
 * um `select` o valor é a chave da opção: o cartão dizia `in_review` logo acima de "Status: Em análise".
 * O rótulo vem das opções que o contexto já entrega no idioma do convidado — as mesmas do resumo.
 */
export const portalRecordDisplayTitle = (
  screen: Pick<PortalScreenInfo, 'titleFieldKey' | 'fields'> | null | undefined,
  record: Pick<PortalRecord, 'title' | 'data'>,
): string => {
  const field = screen?.titleFieldKey ? screen.fields.find((one) => one.key === screen.titleFieldKey) : undefined;
  if (field?.type !== 'select') return record.title;
  const raw = record.data[field.key];
  if (raw === undefined || raw === null || raw === '') return record.title;
  const labelOf = (key: unknown): string => field.options?.find((option) => option.key === key)?.label ?? String(key);
  return Array.isArray(raw) ? raw.map(labelOf).join(', ') : labelOf(raw);
};

export interface PortalDocument {
  id: string;
  name: string;
  type: string | null;
  description: string | null;
  createdAt: Date | null;
  /** O SHA-256 do arquivo, para o convidado conferir o que recebeu. `null` enquanto não foi calculado. */
  sha256: string | null;
}

/** Um convidado, como o escritório o administra. */
export interface PortalGuest {
  userId: string;
  email: string;
  displayName: string;
  subjectKeys: string[];
  /** O papel dele em cada sujeito que tem um. */
  subjectRoles: PortalSubjectRole[];
  /** O que ele provou ao entrar por um provedor do escritório. Ausente: entra pelo link de e-mail. */
  identity?: PortalVerifiedIdentity;
  /** O escritório desligou o método por que ele entra — o convite está aqui, e não abre nada. */
  suspended?: boolean;
}

/** O convite que exige provar um atributo — listado até ser revogado, aceito ou não. */
export interface PortalIdentityInvite {
  id: string;
  email: string;
  displayName: string;
  claim: PortalRequiredClaim;
  subjectKeys: string[];
  /** O papel em cada sujeito que tem um — o que a conta recebe ao aceitar. */
  subjectRoles: PortalSubjectRole[];
  /** Alguém já entrou por ele. */
  accepted: boolean;
}

/**
 * Onde a próxima página das listas do portal começa. A ordem é pelo e-mail, desempatada pelo id —
 * dois convites por identidade podem ter o mesmo e-mail, e sem o id a página pulava um deles.
 */
export interface PortalListCursor {
  email: string;
  id: string;
}

/**
 * Uma página das listas de convidados e de convites. `search` é o COMEÇO do e-mail: é a busca que a
 * consulta resolve sozinha, sem índice novo nem campo novo gravado — numa prefeitura são milhares de
 * convidados, e a lista inteira não cabe numa leitura.
 */
export interface PortalListQuery {
  search: string;
  after: PortalListCursor | null;
  pageSize: number;
}

export interface PortalListPage<T> {
  items: T[];
  /** Ausente quando esta é a última página. */
  next: PortalListCursor | null;
}

/** A configuração de entrada como a aba a vê — o segredo do cliente nunca volta, só SE existe. */
export interface PortalSignInSettingsView extends PortalSignInSettings {
  providers: Array<PortalIdentityProvider & { hasSecret: boolean }>;
}

/**
 * Os marcadores que as boas-vindas do escritório aceitam — a mesma sintaxe `{nome}` do catálogo de
 * mensagens, e só o que o portal sabe sem perguntar.
 */
export const PORTAL_WELCOME_PLACEHOLDERS: readonly string[] = ['firstName', 'name', 'email', 'office'];

/**
 * Os valores dos marcadores. O nome é o da conta, senão o e-mail — a frase nunca fica com um buraco
 * no lugar do nome.
 */
export const portalWelcomeValues = (input: {
  accountName: string;
  email: string;
  office: string;
}): Record<string, string> => ({
  firstName: input.accountName ? input.accountName.split(/\s+/)[0] : input.email,
  name: input.accountName || input.email,
  email: input.email,
  office: input.office,
});

/**
 * Preenche os marcadores conhecidos. O desconhecido fica como está: chave entre chaves pode ser
 * texto do escritório, e apagá-la mudaria o que ele escreveu.
 */
export const fillPortalWelcome = (text: string, values: Readonly<Record<string, string>>): string =>
  text.replace(/\{([\w.]+)\}/g, (match, token: string) => (Object.hasOwn(values, token) ? values[token] : match));

/**
 * Uma APROVAÇÃO pendente para o convidado — a tarefa do passo `approval` em que ele está entre os
 * convidados. A página do registro (`target`) a mostra com os botões de desfecho.
 */
export interface PortalTask {
  id: string;
  title: string;
  message: string;
  outcomes: { key: string; label: string }[];
  target: { collection: string; recordId: string };
  /** Votos no primeiro desfecho que fecham a tarefa; 1 = a primeira decisão. */
  quorum: number;
  /** Quantos votos já foram dados. */
  votes: number;
  /** Este convidado já votou — a tarefa segue aberta à espera dos outros. */
  voted: boolean;
  dueAt: Date | null;
}
