// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/mobileScreen.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/ui/mobileScreen.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { readMobileCard, readMobileDetail } from './mobileTemplate';
import type { MobileCardTemplate, MobileDetailTemplate } from './mobileTemplate';

/**
 * O que uma tela declara sobre o CELULAR (`ScreenDefinition.mobile`).
 *
 * `enabled` decide só se ela está no MENU da casca móvel, e não se ela abre lá: um aviso, a resposta do
 * assistente ou um campo de referência leva a qualquer registro que a pessoa possa ler. Escolher o menu
 * existe porque vinte cadastros numa tela de 6 polegadas escondem os três que se consulta na rua — não
 * é permissão, e tratá-la como uma deixaria link morto em toda notificação.
 */
export interface MobileScreenDeclaration {
  enabled: boolean;
  /** A posição no menu do celular, do menor para o maior. Ausente = depois das que declaram. */
  order?: number | null;
  /**
   * As ações do registro (`viewActionIds`) que o celular oferece, pela `key` e nesta ordem. Ausente ou
   * `null` = todas; vazia = nenhuma. A chave, e não o id: ela atravessa a instalação intacta.
   */
  actions?: string[] | null;
  /** O cartão da lista no celular. Ausente = o `cardTemplate` da tela; sem ele, o cartão padrão. */
  card?: MobileCardTemplate | null;
  /** O arranjo dos dados do registro aberto. Ausente = os campos na ordem do formulário. */
  detail?: MobileDetailTemplate | null;
  /**
   * Criar registro pelo celular (#165). `true` = o formulário inteiro, como no computador; `{ fields }` =
   * só esses campos, e os outros ficam no formulário sem ser desenhados — continuam valendo para a
   * validação, para o `optionsFilter` e para o que é calculado, e nascem com o `defaultValue`. `false`
   * é o escritório que desligou, e sobrevive à atualização da extensão. Ausente = não cria lá.
   */
  create?: MobileCreateDeclaration | null;
}

export type MobileCreateDeclaration = boolean | { fields: string[] };

/** Criar no celular, lido: `fields: null` = o formulário inteiro. `null` = não cria. */
export interface MobileCreate {
  fields: readonly string[] | null;
}

/** O primeiro kernel com a casca móvel. Um anterior ignora a chave e só tem o espaço de trabalho do computador. */
export const MOBILE_SINCE_KERNEL = '2.178.0';

/** O primeiro kernel que executa ações no celular. Um anterior ignora `mobile.actions` e só mostra o registro. */
export const MOBILE_ACTIONS_SINCE_KERNEL = '2.179.0';

/** O primeiro kernel que cria registro no celular. Um anterior ignora `mobile.create` e não oferece "Novo" lá. */
export const MOBILE_CREATE_SINCE_KERNEL = '2.184.0';

export interface MobileScreenIssue {
  message: string;
  messageParams: Record<string, string>;
}

/** As frases de cada problema — literais, para que `verify-messages` confira que existem. */
const ISSUE_KEYS = {
  'not-object': '@core.records/mobile.issue.not-object',
  'enabled': '@core.records/mobile.issue.enabled',
  'order': '@core.records/mobile.issue.order',
  'actions': '@core.records/mobile.issue.actions',
  'create': '@core.records/mobile.issue.create',
} as const;

const issue = (code: keyof typeof ISSUE_KEYS, where: string): MobileScreenIssue => ({
  message: ISSUE_KEYS[code],
  messageParams: { where },
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isActionKey = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const isActionList = (value: unknown): boolean =>
  Array.isArray(value) && value.every(isActionKey) && new Set(value).size === value.length;

const isCreate = (value: unknown): boolean =>
  typeof value === 'boolean' || (isPlainObject(value) && isActionList(value.fields) && (value.fields as unknown[]).length > 0);

const isOrder = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** O que está ERRADO na declaração, para o `check` do pacote. A leitura é tolerante e nunca recusa. */
export const mobileScreenIssues = (raw: unknown, where = 'mobile'): MobileScreenIssue[] => {
  if (raw === undefined || raw === null) return [];
  if (!isPlainObject(raw)) return [issue('not-object', where)];
  return [
    ...(typeof raw.enabled === 'boolean' ? [] : [issue('enabled', `${where}.enabled`)]),
    ...(raw.order === undefined || raw.order === null || isOrder(raw.order) ? [] : [issue('order', `${where}.order`)]),
    ...(raw.actions === undefined || raw.actions === null || isActionList(raw.actions) ? [] : [issue('actions', `${where}.actions`)]),
    ...(raw.create === undefined || raw.create === null || isCreate(raw.create) ? [] : [issue('create', `${where}.create`)]),
  ];
};

/** A declaração como a casca a entende, ou `null`: só `enabled: true` escrito põe a tela no menu. */
export const readMobileScreen = (raw: unknown): MobileScreenDeclaration | null => {
  if (!isPlainObject(raw)) return null;
  const card = readMobileCard(raw.card);
  const detail = readMobileDetail(raw.detail);
  return {
    enabled: raw.enabled === true,
    ...(isOrder(raw.order) ? { order: raw.order } : {}),
    ...(Array.isArray(raw.actions) ? { actions: raw.actions.filter(isActionKey) } : raw.actions === null ? { actions: null } : {}),
    ...(card ? { card } : {}),
    ...(detail ? { detail } : {}),
    ...readCreateDeclaration(raw.create),
  };
};

const readCreateDeclaration = (raw: unknown): Pick<MobileScreenDeclaration, 'create'> => {
  if (typeof raw === 'boolean') return { create: raw };
  if (isPlainObject(raw) && Array.isArray(raw.fields)) {
    const fields = [...new Set(raw.fields.filter(isActionKey))];
    return fields.length > 0 ? { create: { fields } } : {};
  }
  return {};
};

/**
 * O que o celular faz com a declaração: `null` = não oferece "Novo". A tela fora do menu também cria —
 * a aba filha de um registro aberto por um aviso é justamente onde o lançamento mais acontece.
 */
export const readMobileCreate = (mobile: MobileScreenDeclaration | null | undefined): MobileCreate | null => {
  const create = mobile?.create;
  if (create === true) return { fields: null };
  if (create && typeof create === 'object' && create.fields.length > 0) return { fields: create.fields };
  return null;
};

/**
 * As ações depois da atualização: a lista que a tela já tinha fica, e só entra a ação que a versão nova pôs
 * no registro — essa o escritório não teve como recusar. A que ele tirou e o pacote continua declarando não
 * volta. `null` gravado é "todas" escolhido no Form Design, e também fica.
 */
const mergeMobileActions = (
  declared: MobileScreenDeclaration,
  existing: MobileScreenDeclaration,
  addedActionKeys: ReadonlySet<string>,
): Pick<MobileScreenDeclaration, 'actions'> => {
  if (existing.actions === undefined) return declared.actions === undefined ? {} : { actions: declared.actions };
  if (existing.actions === null) return { actions: null };
  const kept = new Set(existing.actions);
  const added = (declared.actions ?? []).filter((key) => addedActionKeys.has(key) && !kept.has(key));
  return { actions: [...existing.actions, ...added] };
};

/** O desenho segue a regra do `cardTemplate`: o que a versão nova declara vence, e a que não declara nenhum mantém o do escritório. */
const mergeMobileTemplates = (
  declared: MobileScreenDeclaration,
  existing: MobileScreenDeclaration,
): Pick<MobileScreenDeclaration, 'card' | 'detail'> => {
  const card = declared.card ?? existing.card;
  const detail = declared.detail ?? existing.detail;
  return { ...(card ? { card } : {}), ...(detail ? { detail } : {}) };
};

/**
 * Ligar, desligar e escolher os campos é decisão do escritório, como as ações: a escolha dele fica, e a
 * extensão só vale onde nada foi escolhido ainda. Da lista nova entra só o campo que ESTA versão criou —
 * uma versão que acrescenta um campo obrigatório e o pede no celular não pode deixá-lo de fora do
 * formulário de quem já tinha a lista; os outros campos que ela passe a pedir são escolha do escritório.
 */
const mergeMobileCreate = (
  declared: MobileScreenDeclaration,
  existing: MobileScreenDeclaration,
  addedFieldKeys: ReadonlySet<string>,
): Pick<MobileScreenDeclaration, 'create'> => {
  const kept = existing.create;
  if (kept === undefined || kept === null) return declared.create === undefined || declared.create === null ? {} : { create: declared.create };
  if (typeof kept === 'boolean' || !declared.create || typeof declared.create !== 'object') return { create: kept };
  const had = new Set(kept.fields);
  const added = declared.create.fields.filter((key) => addedFieldKeys.has(key) && !had.has(key));
  return { create: { fields: [...kept.fields, ...added] } };
};

const NO_KEYS: ReadonlySet<string> = new Set();

/**
 * A declaração depois de a extensão se ATUALIZAR. O `enabled` e as ações que já estavam na tela prevalecem
 * sobre os do pacote: quem tirou uma tela do celular decidiu isso para a própria equipe, e a versão seguinte,
 * que continua declarando `enabled: true`, a devolveria calada. O resto vem do pacote, e a ausência dele não
 * apaga o que o escritório ligou.
 */
export const mergeMobileScreen = (
  declared: MobileScreenDeclaration | null | undefined,
  existing: MobileScreenDeclaration | null | undefined,
  /** As `key`s das ações que esta versão acrescenta ao registro. */
  addedActionKeys: ReadonlySet<string> = NO_KEYS,
  /** As `key`s dos campos que esta versão acrescenta à tela. */
  addedFieldKeys: ReadonlySet<string> = NO_KEYS,
): MobileScreenDeclaration | null => {
  if (!declared) return existing ?? null;
  if (!existing) return declared;
  return {
    enabled: existing.enabled === true,
    ...(declared.order === undefined ? {} : { order: declared.order }),
    ...mergeMobileActions(declared, existing, addedActionKeys),
    ...mergeMobileTemplates(declared, existing),
    ...mergeMobileCreate(declared, existing, addedFieldKeys),
  };
};
