import { isPlainCardObject } from '../../../../../domain/schema/ui/cardTemplate';
import type { CardTemplateFieldInfo, CardTemplateIssue } from '../../../../../domain/schema/ui/cardTemplateIssues';
import { readMobileCreate } from '../../../../../domain/schema/ui/mobileScreen';
import type { MobileScreenDeclaration } from '../../../../../domain/schema/ui/mobileScreen';
import { mobileCreateIssues } from '../../../../../domain/schema/ui/mobileCreateIssues';
import type { MobileCreateFieldInfo } from '../../../../../domain/schema/ui/mobileCreateIssues';
import { DEFAULT_MOBILE_CARD_BODY, defaultMobileDetailBody } from '../../../../../domain/schema/ui/mobileTemplate';
import { mobileCardIssues, mobileDetailIssues } from '../../../../../domain/schema/ui/mobileTemplateIssues';

export interface MobileFormState {
  enabled: boolean;
  /** Texto, porque vazio é uma resposta: a tela fica depois das que têm posição. */
  order: string;
  /** As `key`s das ações que o celular oferece, na ordem. `null` = todas as do registro. */
  actions: string[] | null;
  /** Os desenhos ficam como TEXTO enquanto se digita, como na aba "Cartão". */
  cardCustom: boolean;
  cardSource: string;
  detailCustom: boolean;
  detailSource: string;
  /** "Novo" no celular (#165). */
  create: boolean;
  /** Os campos que o celular pede, na ordem. `null` = o formulário inteiro. */
  createFields: string[] | null;
}

export const EMPTY_MOBILE_FORM: MobileFormState = {
  enabled: false, order: '', actions: null, cardCustom: false, cardSource: '', detailCustom: false, detailSource: '',
  create: false, createFields: null,
};

const sourceOf = (drawing: unknown): string => (drawing ? JSON.stringify(drawing, null, 2) : '');

export const toMobileForm = (mobile: MobileScreenDeclaration | null | undefined): MobileFormState => {
  const created = readMobileCreate(mobile);
  return {
    enabled: mobile?.enabled === true,
    order: mobile?.order === undefined || mobile.order === null ? '' : String(mobile.order),
    actions: mobile?.actions ? [...mobile.actions] : null,
    cardCustom: !!mobile?.card,
    cardSource: sourceOf(mobile?.card),
    detailCustom: !!mobile?.detail,
    detailSource: sourceOf(mobile?.detail),
    create: created !== null,
    createFields: created?.fields ? [...created.fields] : null,
  };
};

/** Os pontos de partida de quem liga um desenho: um quadro em branco não ensina nada. */
export const defaultMobileCardSource = (): string => sourceOf({ body: DEFAULT_MOBILE_CARD_BODY });
export const defaultMobileDetailSource = (fields: readonly { key: string; section: string | null; hidden: boolean }[]): string =>
  sourceOf({ body: defaultMobileDetailBody(fields.filter((field) => !field.hidden)) });

type Parsed = { value: Record<string, unknown> | null; issue: null } | { value: null; issue: CardTemplateIssue };

const parse = (custom: boolean, source: string, where: string): Parsed => {
  if (!custom) return { value: null, issue: null };
  try {
    const parsed: unknown = JSON.parse(source.trim() || '{}');
    return isPlainCardObject(parsed)
      ? { value: parsed, issue: null }
      : { value: null, issue: { message: '@core.records/mobile.issue.template', messageParams: { where } } };
  } catch (caught) {
    return {
      value: null,
      issue: {
        message: '@core.records/portal-template.issue.json',
        messageParams: { where, error: caught instanceof Error ? caught.message : String(caught) },
      },
    };
  }
};

const parseCard = (form: MobileFormState): Parsed => parse(form.cardCustom, form.cardSource, 'mobile.card');
const parseDetail = (form: MobileFormState): Parsed => parse(form.detailCustom, form.detailSource, 'mobile.detail');

/** O que está errado em cada desenho: o portão do pacote, mais o JSON que ainda não parseia. */
export const mobileCardFormIssues = (form: MobileFormState, fields: readonly CardTemplateFieldInfo[]): CardTemplateIssue[] => {
  const { value, issue } = parseCard(form);
  return issue ? [issue] : mobileCardIssues(value, fields);
};

export const mobileDetailFormIssues = (form: MobileFormState, fields: readonly CardTemplateFieldInfo[]): CardTemplateIssue[] => {
  const { value, issue } = parseDetail(form);
  return issue ? [issue] : mobileDetailIssues(value, fields);
};

/**
 * A chave de um campo que saiu da tela não tem linha no painel, e gravá-la faria o `check` recusar a
 * tela depois. Tela sem campos próprios (a visão sobre outra coleção) não tem com que comparar.
 */
const knownCreateFields = (keys: readonly string[], fieldKeys: readonly string[]): string[] =>
  (fieldKeys.length === 0 ? [...keys] : keys.filter((key) => fieldKeys.includes(key)));

/**
 * Desligar só grava `false` onde já havia uma declaração: é ela que segura a escolha do escritório contra a
 * atualização da extensão (`mergeMobileScreen`). Quem nunca ligou não declara nada, e a extensão continua
 * podendo oferecer "Novo" numa versão futura.
 */
const createOf = (
  form: MobileFormState,
  declared: MobileScreenDeclaration | null | undefined,
  fieldKeys: readonly string[],
): Pick<MobileScreenDeclaration, 'create'> => {
  if (!form.create) return declared?.create === undefined || declared.create === null ? {} : { create: false };
  if (form.createFields === null) return { create: true };
  return { create: { fields: knownCreateFields(form.createFields, fieldKeys) } };
};

/**
 * O que impede gravar a escolha de "Novo": a lista vazia, e o obrigatório que ninguém preenche deixado de
 * fora — a mesma conferência do `check`, para o painel não aceitar o que o pacote recusaria.
 */
export const mobileCreateFormIssues = (form: MobileFormState, fields: readonly MobileCreateFieldInfo[]): CardTemplateIssue[] => {
  if (!form.create || form.createFields === null) return [];
  const listed = knownCreateFields(form.createFields, fields.map((field) => field.key));
  if (listed.length === 0) return [{ message: '@core.records/mobile.panel.create.empty', messageParams: {} }];
  return mobileCreateIssues({ create: { fields: listed } }, fields)
    .filter((issue) => issue.message.endsWith('/mobile.issue.create-required'))
    .map((issue) => ({ message: '@core.records/mobile.panel.create.required', messageParams: { field: issue.messageParams.field ?? '' } }));
};

/**
 * Desligada, a declaração é gravada com `enabled: false`, e não apagada: é ela que segura a escolha do
 * escritório quando a extensão dona da tela se atualiza (`mergeMobileScreen`). Pela mesma razão, voltar a
 * "todas" numa tela que tinha lista (`declared`) grava `null`: a chave ausente deixaria a lista do pacote voltar.
 * O desenho que não parseia não tem o que gravar: quem chama confere os problemas antes.
 */
export const fromMobileForm = (
  form: MobileFormState,
  declared?: MobileScreenDeclaration | null,
  fieldKeys: readonly string[] = [],
): MobileScreenDeclaration => {
  const order = form.order.trim() === '' ? Number.NaN : Number(form.order);
  const card = parseCard(form).value;
  const detail = parseDetail(form).value;
  return {
    enabled: form.enabled,
    ...(Number.isFinite(order) ? { order } : {}),
    ...(form.actions ? { actions: form.actions } : declared?.actions === undefined ? {} : { actions: null }),
    ...(card ? { card: card as unknown as MobileScreenDeclaration['card'] } : {}),
    ...(detail ? { detail: detail as unknown as MobileScreenDeclaration['detail'] } : {}),
    ...createOf(form, declared, fieldKeys),
  };
};

/** Põe ou tira a ação (ou o campo de "Novo") da lista; o que entra vai para o fim. */
export const toggleMobileAction = (actions: readonly string[], key: string): string[] =>
  (actions.includes(key) ? actions.filter((one) => one !== key) : [...actions, key]);

/** Troca a ação de lugar com a vizinha. Nas pontas, fica onde está. */
export const moveMobileAction = (actions: readonly string[], key: string, step: -1 | 1): string[] => {
  const from = actions.indexOf(key);
  const to = from + step;
  if (from < 0 || to < 0 || to >= actions.length) return [...actions];
  const next = [...actions];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};
