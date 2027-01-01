import type { PortalActionLike, PortalScreenLike } from '../schema/portal';
import type { PortalHomeSettings } from '../schema/portalExtensionPoints';
import type { PortalTextOverride } from '../schema/portalText';
import type { PortalReprojectionState } from '../schema/portalReprojection';
import type { PortalVerifiedIdentity } from '../schema/portalIdentity';
import type { PortalSubjectRole } from '../schema/portalRole';
import type { RecordDocumentLinkState } from '../services/recordDocumentLinks';
import type { FieldLookupBinding } from '../schema/fieldRules';
import type { FieldSurface } from '../entities/entitySchemas';

export type { PortalReprojectionState };

/** Uma tela do escritório como o portal a lê — com os rótulos, para o contexto que a casca recebe. */
export interface PortalScreen extends PortalScreenLike {
  titleSingular: string;
  titlePlural: string;
  /** O título do registro novo como frase inteira (`titleNew`, #45), quando a tela o declara. */
  titleNew?: string | null;
  icon: string;
  fields: Array<{
    key: string;
    label: string;
    type?: string;
    refEntity?: string | null;
    multi?: boolean;
    required?: boolean;
    defaultValue?: unknown;
    options?: PortalFieldOption[];
    /** A lista do escritório de onde vêm as opções que o campo não declara. */
    lookupCollection?: string | null;
    optionsColored?: boolean;
    /** A chave do preset de máscara de um campo `masked` — resolvida no catálogo só para quem preenche. */
    mask?: string;
    /** O `logic.onChangeLookup` do campo: a busca externa que o formulário do portal também roda. */
    onChangeLookup?: FieldLookupBinding;
    /**
     * O `optionsFilter` como está no documento — não conferido: quem o leva ao convidado é
     * `portalOptionsFilter`, que só o deixa passar quando o portal consegue respondê-lo.
     */
    optionsFilter?: unknown;
    /** Onde o campo é desenhado (`FieldDefinition.visibleIn`) — no portal, só o desenho padrão do exposto. */
    visibleIn?: FieldSurface[] | null;
  }>;
  /** A ordem da listagem (`listOrder`) como está no documento — quem a leva ao convidado é `guestListOrder`. */
  listOrder?: unknown;
}

/** Uma ação do escritório como o portal a lê — o botão que o convidado vê e o fluxo que ele dispara. */
export interface PortalActionDefinition extends PortalActionLike {
  title: string;
  icon: string;
  confirmMessage: string | null;
  danger: boolean;
}

/** Uma opção de campo `select` como o convidado a recebe: chave, rótulo e — quando há — a cor. */
export interface PortalFieldOption {
  key: string;
  label: string;
  color?: string;
}

export interface PortalUserRecord {
  userId: string;
  email: string;
  displayName: string;
  subjectKeys: string[];
  /** O papel em cada sujeito que tem um (EV-38). Ausente ou vazio: nenhum papel em sujeito nenhum. */
  subjectRoles?: PortalSubjectRole[];
  /** O idioma de quem convidou — o do portal, quando ninguém escolheu outro. */
  locale?: string;
  /** O que o convidado provou ao entrar por um provedor do escritório. Ausente: entrou pelo link de e-mail. */
  identity?: PortalVerifiedIdentity;
  /** O escritório desligou o método por que ele entra — o convite existe, e não abre nada. */
  suspended?: boolean;
  /**
   * O ESCRITÓRIO está suspenso (#121), carimbado no convite. Quem lê o convite o recebe também em
   * `suspended`, e por isso toda guarda que já recusava o convite suspenso recusa este sem mudar; o
   * campo à parte só serve para a recusa dizer o motivo certo.
   */
  organizationSuspended?: boolean;
  /** Desde quando é convidado, em ms. Quem foi revogado e convidado de novo recomeça daqui. */
  addedAt?: number;
}

export interface PortalUserGrant {
  userId: string;
  email: string;
  displayName: string;
  tenantName: string;
  invitedBy: string;
  locale?: string;
}

export interface PortalProjection {
  collection: string;
  recordId: string;
  screenId: string;
  subjectKeys: string[];
  audience: string[];
  title: string;
  data: Record<string, unknown>;
  /** O rótulo do registro APONTADO por cada campo `reference` exposto — o id não diz nada a quem é de fora. */
  labels: Record<string, string>;
  /**
   * O registro-PAI no portal (`colecao/id`): o prestador de uma nota, a nota de um item. É por ele que
   * a casca mostra os filhos dentro do pai, em vez de soltos numa aba.
   */
  parentKeys: string[];
  /**
   * O pai PRINCIPAL, como campo simples — o primeiro de `parentKeys`. Existe porque o Firestore aceita
   * um `array-contains` por consulta, e o `audience` já ocupa o lugar: é por este campo que o portal
   * pede ao servidor só os filhos do registro aberto, os mais recentes primeiro e com limite.
   */
  parentKey: string;
  /**
   * A edição está aberta para este registro AGORA — a condição do escritório, avaliada quando ele foi
   * gravado. Serve só para a casca mostrar o botão: a callable confere tudo de novo a cada pedido.
   */
  editable: boolean;
  /** Quem o criou pelo portal — o dono de `onlyOwn`. Criado no escritório, `null`. */
  portalOwner: string | null;
  /**
   * O registro é de TODO convidado ativo do escritório (`subject: 'public'`) — é o que a regra lê para
   * liberá-lo sem `audience`. Ausente nos demais: a projeção que não é pública não ganha campo novo, e
   * não é regravada por ele.
   */
  public?: true;
}

export interface PortalDocumentProjection {
  name: string;
  type: string | null;
  description: string | null;
  createdAt: unknown;
  /** O SHA-256 do arquivo, para o convidado conferir o que recebeu. `null` enquanto não foi calculado. */
  sha256: string | null;
}

export interface SharedRecordDocument extends PortalDocumentProjection {
  id: string;
  url: string;
}

/** O documento como a entrega ao portal o lê — com o arquivo e o estado do link permanente. */
export interface RecordDocumentForPortal extends SharedRecordDocument {
  portalShared: boolean;
  /** Só o caminho que mora na pasta do próprio registro (`recordDocumentStoragePath`); senão `null`. */
  storagePath: string | null;
  link: RecordDocumentLinkState;
}

export interface ProjectionPage {
  items: Array<{ id: string; subjectKeys: string[]; audience: string[] }>;
  next: string | null;
}

export interface RecordPage {
  items: Array<{ id: string; data: Record<string, unknown> }>;
  next: string | null;
}

export interface IPortalRepository {
  /** O que o escritório configurou na home do portal — boas-vindas, menu e widgets. */
  getHomeSettings(tenantId: string): Promise<PortalHomeSettings>;
  /** Os textos do portal que o escritório editou (`portalTexts`) — vencem o do pacote no mesmo idioma. */
  listPortalTexts(tenantId: string): Promise<PortalTextOverride[]>;
  /** Todas as telas do escritório, com a declaração `portal` de cada uma (ou nenhuma). */
  getScreens(tenantId: string, options?: { fresh?: boolean }): Promise<PortalScreen[]>;
  /** As opções que o escritório cadastrou numa lista (`lookupCollection`) — só chave, rótulo e cor. */
  getLookupOptions(tenantId: string, collection: string): Promise<PortalFieldOption[]>;
  getRecord(tenantId: string, collection: string, recordId: string): Promise<Record<string, unknown> | undefined>;
  /** As ações do escritório com estes ids — a que não existe mais simplesmente não vem. */
  getActions(tenantId: string, ids: readonly string[]): Promise<PortalActionDefinition[]>;
  /**
   * Os registros que apontam para `recordId` pelo campo — os dependentes que herdam o sujeito dele, ou
   * os que mostram o título dele no rótulo. Sem `limit`, todos.
   */
  getRecordsReferencing(
    tenantId: string,
    collection: string,
    fieldKey: string,
    recordId: string,
    multi: boolean,
    limit?: number,
  ): Promise<Array<{ id: string; data: Record<string, unknown> }>>;
  listRecords(tenantId: string, collection: string, after: string | null, pageSize: number): Promise<RecordPage>;

  /** Quem é convidado de algum destes sujeitos. */
  audienceFor(tenantId: string, subjectKeys: string[]): Promise<string[]>;
  getProjection(tenantId: string, projectionId: string): Promise<PortalProjection | null>;
  /**
   * A projeção lida E o documento como está gravado (sem o carimbo `updatedAt`). O gravado é o que diz
   * se regravar muda alguma coisa: a leitura completa com padrão o campo que falta, e um documento sem
   * ele pareceria igual ao novo para sempre.
   */
  getStoredProjection(
    tenantId: string,
    projectionId: string,
  ): Promise<{ projection: PortalProjection; stored: Record<string, unknown> } | null>;
  writeProjection(tenantId: string, projectionId: string, projection: PortalProjection): Promise<void>;
  /** Apaga a projeção e os documentos projetados dela. */
  deleteProjection(tenantId: string, projectionId: string): Promise<void>;
  /** Apaga só os documentos projetados — a tela deixou de expor documentos. */
  clearDocumentProjections(tenantId: string, projectionId: string): Promise<void>;
  projectionsForSubject(tenantId: string, subjectKey: string, after: string | null, pageSize: number): Promise<ProjectionPage>;
  projectionsOfCollection(tenantId: string, collection: string, after: string | null, pageSize: number): Promise<ProjectionPage>;
  setAudiences(tenantId: string, changes: Array<{ projectionId: string; audience: string[] }>): Promise<void>;
  /** Quantos registros a coleção tem, ou quantas projeções dela existem — o tamanho de uma passada. */
  countRecords(tenantId: string, collection: string): Promise<number>;
  countProjectionsOfCollection(tenantId: string, collection: string): Promise<number>;

  listReprojections(tenantId: string): Promise<Map<string, PortalReprojectionState>>;
  /**
   * Lê e grava o job da coleção numa transação. `mutate` devolve o estado novo, ou `null` para não
   * gravar nada — e o que ele devolveu é o que volta.
   */
  updateReprojection(
    tenantId: string,
    collection: string,
    mutate: (current: PortalReprojectionState | null) => PortalReprojectionState | null,
  ): Promise<PortalReprojectionState | null>;
  /**
   * Lê os jobs de TODAS as coleções do escritório e grava numa transação só. `mutate` devolve só os
   * jobs que mudam — vazio, nada é gravado. É o que garante uma passada andando por vez.
   */
  updateReprojections(
    tenantId: string,
    mutate: (states: ReadonlyMap<string, PortalReprojectionState>) => Map<string, PortalReprojectionState>,
  ): Promise<Map<string, PortalReprojectionState>>;

  sharedDocuments(tenantId: string, collection: string, recordId: string): Promise<SharedRecordDocument[]>;
  getRecordDocument(
    tenantId: string,
    collection: string,
    recordId: string,
    documentId: string,
  ): Promise<RecordDocumentForPortal | null>;
  /** Os documentos já projetados no registro do portal, por id. */
  getDocumentProjections(tenantId: string, projectionId: string): Promise<Map<string, PortalDocumentProjection>>;
  writeDocumentProjection(
    tenantId: string,
    projectionId: string,
    documentId: string,
    projection: PortalDocumentProjection,
  ): Promise<void>;
  deleteDocumentProjection(tenantId: string, projectionId: string, documentId: string): Promise<void>;

  getPortalUser(tenantId: string, userId: string): Promise<PortalUserRecord | null>;
  listPortalUsers(tenantId: string): Promise<PortalUserRecord[]>;
  /**
   * Vincula o sujeito ao convite (criando-o se preciso). `granted` quando o vínculo é NOVO; com `role`,
   * o papel do sujeito passa a ser esse, e `roleChanged` diz se mudou. Sem `role`, o papel que o
   * sujeito já tinha fica — convidar de novo sem papel não tira o que alguém deu.
   */
  grantSubject(
    tenantId: string,
    grant: PortalUserGrant,
    subjectKey: string,
    role?: string,
  ): Promise<{ granted: boolean; roleChanged: boolean }>;
  /**
   * Tira o sujeito do convite — e o papel dele; sem sujeito nenhum, o convite deixa de existir. `true`
   * quando algo saiu — o convite que não tinha aquele sujeito, ou que não existe, não muda.
   */
  revokeSubject(tenantId: string, userId: string, subjectKey: string | null): Promise<boolean>;

  /** O arquivo que o convidado deixou na área de espera — `null` quando não está lá. */
  readStagedUpload(tenantId: string, userId: string, uploadId: string): Promise<{ data: Buffer; contentType: string } | null>;
  deleteStagedUpload(tenantId: string, userId: string, uploadId: string): Promise<void>;

  /** A marca gravada ANTES de a conta existir — é ela que diz ao bootstrap que não há escritório a criar. */
  markInvite(email: string, tenantId: string): Promise<void>;
  hasInvite(email: string): Promise<boolean>;
}

/**
 * O limite de convites NOVOS por automação, por escritório e por hora. `consume` reserva uma vaga e
 * responde `false` quando a hora já esgotou — a reserva e a conferência são uma operação só, para
 * que duas execuções simultâneas não passem as duas pela última vaga.
 */
export interface IPortalInviteQuota {
  consume(tenantId: string, limit: number, now: Date): Promise<boolean>;
}

/** A conta de login de quem é convidado. Separada porque é outro serviço do Firebase. */
export interface IPortalAccountService {
  findUserIdByEmail(email: string): Promise<{ userId: string; displayName: string | null } | null>;
  createAccount(email: string): Promise<string>;
}
