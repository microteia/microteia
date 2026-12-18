import { isPlainCardObject } from '../../../../../domain/schema/ui/cardTemplate';
import type { CardTemplateFieldInfo, CardTemplateIssue } from '../../../../../domain/schema/ui/cardTemplateIssues';
import type { MobileScreenDeclaration } from '../../../../../domain/schema/ui/mobileScreen';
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
}

export const EMPTY_MOBILE_FORM: MobileFormState = {
  enabled: false, order: '', actions: null, cardCustom: false, cardSource: '', detailCustom: false, detailSource: '',
};

const sourceOf = (drawing: unknown): string => (drawing ? JSON.stringify(drawing, null, 2) : '');

export const toMobileForm = (mobile: MobileScreenDeclaration | null | undefined): MobileFormState => ({
  enabled: mobile?.enabled === true,
  order: mobile?.order === undefined || mobile.order === null ? '' : String(mobile.order),
  actions: mobile?.actions ? [...mobile.actions] : null,
  cardCustom: !!mobile?.card,
  cardSource: sourceOf(mobile?.card),
  detailCustom: !!mobile?.detail,
  detailSource: sourceOf(mobile?.detail),
});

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
 * Desligada, a declaração é gravada com `enabled: false`, e não apagada: é ela que segura a escolha do
 * escritório quando a extensão dona da tela se atualiza (`mergeMobileScreen`). Pela mesma razão, voltar a
 * "todas" numa tela que tinha lista (`declared`) grava `null`: a chave ausente deixaria a lista do pacote voltar.
 * O desenho que não parseia não tem o que gravar: quem chama confere os problemas antes. O `create` que o
 * painel ainda não edita (#165) atravessa intacto: salvar a ordem não pode tirar do celular o botão "Novo".
 */
export const fromMobileForm = (
  form: MobileFormState,
  declared?: MobileScreenDeclaration | null,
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
    ...(declared?.create === undefined ? {} : { create: declared.create }),
  };
};

/** Põe ou tira a ação da lista; a que entra vai para o fim. */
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
