// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/navFilters.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin, ScreenModuleTemplate, TemplateField } from '../../entities/MarketplacePlugin';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import { isMemberReferenceField } from '../../schema/memberVisibility';
import { extractFieldExpressionPaths } from '../../schema/fieldExpression';
import {
  NAV_BADGE_NAVIGATE_SINCE_KERNEL, NAV_FILTER_PRESENCE_SINCE_KERNEL, NAV_FILTER_RELATIVE_SINCE_KERNEL,
  NAV_FILTER_VIEWER_VIA_SINCE_KERNEL, UI_NAV_POINT,
  type UiNavDayFilter, type UiNavFilter,
  type UiNavPresenceFilter, type UiNavValueFilter, type UiNavViewerFilter,
} from '../../schema/ui/uiExtensionPoints';
import {
  FILTER_EMPTY_KEY, FILTER_FILLED_KEY, FILTER_RANGE_TO_SUFFIX, isPresenceFilterable,
} from '../../services/customFieldValues';
import type { LocalizedIssue } from './pluginReferences';
import { templateSourceId } from './screenModule';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CHECKBOX_VALUES = ['true', 'false'];
const RELATIVE_DAY = /^today(?:([+-])(\d{1,4}))?$/;
const DAY_MS = 86_400_000;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

type TermCandidate = { key?: unknown; values?: unknown; empty?: unknown; viewer?: unknown; from?: unknown; until?: unknown };

const TERM_KINDS = ['values', 'empty', 'viewer', 'from', 'until'] as const;

/** O termo traz a chave e SÓ as propriedades da forma dele: as das outras formas ficam ausentes. */
const termOf = (term: unknown, own: readonly (typeof TERM_KINDS)[number][]): TermCandidate | null => {
  const candidate = term as TermCandidate | null;
  if (!candidate || typeof candidate !== 'object' || text(candidate.key) === undefined) return null;
  return TERM_KINDS.every((kind) => own.includes(kind) || candidate[kind] === undefined) ? candidate : null;
};

const isValueTerm = (term: unknown): term is UiNavValueFilter => {
  const candidate = termOf(term, ['values']);
  return !!candidate
    && Array.isArray(candidate.values)
    && candidate.values.length > 0
    && candidate.values.every((value) => text(value) !== undefined);
};

const isPresenceTerm = (term: unknown): term is UiNavPresenceFilter =>
  typeof termOf(term, ['empty'])?.empty === 'boolean';

/** `{ via }` com o nome de UM campo, e nada além: outra chave ao lado seria uma forma que ninguém lê. */
const viaOf = (viewer: unknown): string | null => {
  if (!viewer || typeof viewer !== 'object' || Array.isArray(viewer)) return null;
  const keys = Object.keys(viewer);
  if (keys.length !== 1 || keys[0] !== 'via') return null;
  return text((viewer as { via?: unknown }).via)?.trim() ?? null;
};

const isViewerTerm = (term: unknown): term is UiNavViewerFilter => {
  const viewer = termOf(term, ['viewer'])?.viewer;
  return viewer === true || viaOf(viewer) !== null;
};

/** O campo do cadastro que aponta o membro, quando o termo é `viewer: { via }` (#164); senão, `null`. */
export const viewerViaOf = (term: UiNavFilter): string | null =>
  isViewerTerm(term) && term.viewer !== true ? viaOf(term.viewer) : null;

/** A FORMA do termo de dia; se o texto é um dia relativo, quem diz é `dayValueIssues`, com o valor à vista. */
const isDayTerm = (term: unknown): term is UiNavDayFilter => {
  const candidate = termOf(term, ['from', 'until']);
  if (!candidate || (candidate.from === undefined && candidate.until === undefined)) return false;
  return [candidate.from, candidate.until].every((bound) => bound === undefined || text(bound) !== undefined);
};

const isRelativeTerm = (term: unknown): term is UiNavViewerFilter | UiNavDayFilter =>
  isViewerTerm(term) || isDayTerm(term);

const isTerm = (term: unknown): term is UiNavFilter =>
  isValueTerm(term) || isPresenceTerm(term) || isRelativeTerm(term);

const isRelativeDay = (bound: string): boolean => RELATIVE_DAY.test(bound.trim());

/**
 * `'today'`, `'today+N'` ou `'today-N'` sobre o dia do escritório, em `AAAA-MM-DD`; `null` fora disso.
 * A conta é sobre o DIA, em UTC, e não sobre um instante: somar 24h a uma meia-noite local atravessa o
 * horário de verão e cai no dia errado.
 */
export const resolveRelativeDay = (bound: string, today: string): string | null => {
  const match = RELATIVE_DAY.exec(bound.trim());
  if (!match || !ISO_DAY.test(today)) return null;
  const offset = match[2] ? Number(match[2]) * (match[1] === '-' ? -1 : 1) : 0;
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
};

/** O que só se sabe no clique: quem está olhando e que dia é no escritório. */
export interface NavFilterContext {
  viewerId: string;
  /** `AAAA-MM-DD`, no fuso do escritório. */
  today: string;
  /**
   * Por chave do termo `viewer: { via }`, os ids dos registros do cadastro que apontam quem olha (#164) —
   * consultados no clique, porque o menu não sabe deles. Chave ausente ou lista vazia: o termo fica de fora.
   */
  viewerLinks?: Readonly<Record<string, readonly string[]>>;
}

/**
 * O filtro de um atalho na forma que a listagem entende (`{ key, values }`, a dos filtros salvos e do
 * recado de navegação). O termo de valor passa como está; os de presença se juntam nos dois tokens da
 * tela (`FILTER_EMPTY_KEY` / `FILTER_FILLED_KEY`), cujos valores são as chaves dos campos.
 *
 * Os termos relativos viram valores comuns AQUI, com o `context` do clique: `viewer` é o id de quem
 * olha, e `from` / `until` as duas pontas da data (`<key>` e `<key>:ate`). Daí em diante a lista não
 * sabe que eles foram relativos — a barra mostra o nome e a data, e a lista paginada leva o filtro ao
 * servidor como qualquer outro. Sem `context`, ou sem quem olha, o termo relativo fica de fora.
 *
 * Termo fora das formas é descartado, não repassado: o portão já o recusou, e um token sem
 * `values` derrubaria a barra de filtros.
 */
export const navFilterTokens = (
  filter: readonly UiNavFilter[],
  context?: NavFilterContext,
): { key: string; values: string[] }[] => {
  const tokens = filter.filter(isValueTerm).map((term) => ({ key: term.key, values: [...term.values] }));
  if (context) {
    if (context.viewerId) {
      filter.filter(isViewerTerm).forEach((term) => {
        if (viewerViaOf(term) === null) {
          tokens.push({ key: term.key, values: [context.viewerId] });
          return;
        }
        const linked = (context.viewerLinks?.[term.key] ?? []).filter((value) => text(value) !== undefined);
        if (linked.length > 0) tokens.push({ key: term.key, values: [...new Set(linked)] });
      });
    }
    filter.filter(isDayTerm).forEach((term) => {
      const from = term.from === undefined ? null : resolveRelativeDay(term.from, context.today);
      const until = term.until === undefined ? null : resolveRelativeDay(term.until, context.today);
      if (from) tokens.push({ key: term.key, values: [from] });
      if (until) tokens.push({ key: `${term.key}${FILTER_RANGE_TO_SUFFIX}`, values: [until] });
    });
  }
  const presence = filter.filter(isPresenceTerm);
  const keysWhere = (empty: boolean): string[] =>
    [...new Set(presence.filter((term) => term.empty === empty).map((term) => term.key))];
  const empties = keysWhere(true);
  const filled = keysWhere(false);
  if (empties.length > 0) tokens.push({ key: FILTER_EMPTY_KEY, values: empties });
  if (filled.length > 0) tokens.push({ key: FILTER_FILLED_KEY, values: filled });
  return tokens;
};

/**
 * O campo que a chave do termo filtra, ou `undefined`. É a mesma régua da listagem
 * (`useCustomFieldListing`): só campo `filterable` que não seja arquivo, e a data também pela ponta
 * `<chave>:ate`.
 */
const filteredField = (screen: ScreenModuleTemplate, key: string): TemplateField | undefined => {
  const fieldKey = key.endsWith(FILTER_RANGE_TO_SUFFIX) ? key.slice(0, -FILTER_RANGE_TO_SUFFIX.length) : key;
  const field = screen.fields.find((candidate) => candidate.key === fieldKey);
  if (!field?.filterable || field.type === 'file') return undefined;
  if (fieldKey !== key && field.type !== 'date') return undefined;
  return field;
};

/**
 * Os valores que o campo aceita, ou `null` quando aqui não dá para saber: a lista de opções do
 * escritório (`lookupCollection`) e o registro referenciado só existem na instalação.
 */
const acceptedValues = (field: TemplateField): ((value: string) => boolean) | null => {
  if (field.type === 'checkbox') return (value) => CHECKBOX_VALUES.includes(value);
  if (field.type === 'date') return (value) => ISO_DAY.test(value);
  if (field.type === 'select' && !field.lookupCollection && (field.options ?? []).length > 0) {
    const keys = new Set((field.options ?? []).map((option) => option.key));
    return (value) => keys.has(value);
  }
  return null;
};

/**
 * O termo de presença vale sobre o CAMPO, nunca sobre a ponta `<chave>:ate` de uma data. A caixa de
 * seleção é recusada com o motivo, e não como "não filtrável": ela filtra, só que nunca está vazia.
 */
const presenceIssues = (screen: ScreenModuleTemplate, term: UiNavPresenceFilter, id: string): LocalizedIssue[] => {
  const field = screen.fields.find((candidate) => candidate.key === term.key);
  if (field?.filterable && field.type === 'checkbox') {
    return [{ message: '@core.marketplace/issue.package.nav.filter.presence', messageParams: { id, key: term.key } }];
  }
  return field && isPresenceFilterable(field) ? [] : [{
    message: '@core.marketplace/issue.package.nav.filter.not-filterable',
    messageParams: { id, key: term.key, screen: screen.key },
  }];
};

/**
 * `viewer` vale sobre uma referência `filterable` a `members` — simples ou múltipla, que a lista já
 * filtra pelo id. Sobre outra referência o id de quem olha não casaria registro nenhum.
 */
const viewerIssues = (
  pkg: MarketplacePlugin,
  screen: ScreenModuleTemplate,
  term: UiNavViewerFilter,
  id: string,
): LocalizedIssue[] => {
  const field = screen.fields.find((candidate) => candidate.key === term.key);
  if (!field?.filterable) {
    return [{ message: '@core.marketplace/issue.package.nav.filter.not-filterable', messageParams: { id, key: term.key, screen: screen.key } }];
  }
  const via = viewerViaOf(term);
  if (via === null) {
    return isMemberReferenceField(field)
      ? []
      : [{ message: '@core.marketplace/issue.package.nav.filter.viewer', messageParams: { id, key: term.key } }];
  }
  return viewerViaIssues(pkg, field, term.key, via, id);
};

/**
 * `viewer: { via }` vale sobre uma referência `filterable` a uma TELA — o cadastro —, e `via` é o campo
 * dele que aponta `members`. Sobre referência a `members` a forma é `viewer: true`, e é isso que a recusa
 * diz. O cadastro de uma dependência não tem os campos à vista daqui, e passa sem veredito.
 */
const viewerViaIssues = (
  pkg: MarketplacePlugin,
  field: TemplateField,
  key: string,
  via: string,
  id: string,
): LocalizedIssue[] => {
  const register = text(field.refEntity);
  if (field.type !== 'reference' || register === undefined || isMemberReferenceField(field)) {
    return [{ message: '@core.marketplace/issue.package.nav.filter.viewer-via.field', messageParams: { id, key } }];
  }
  // `refEntity` nomeia a COLEÇÃO (#172): a tela que a descreve, a que declara o `via` primeiro, e a chave só
  // como último recurso — a mesma leitura do clique (`viewerRegisterScreen`).
  const screens = pkg.screens ?? [];
  const byCollection = screens.filter((candidate) => (candidate.dataCollection ?? candidate.key) === register);
  const pool = byCollection.length > 0 ? byCollection : screens.filter((candidate) => candidate.key === register);
  const registerScreen = pool.find((candidate) => candidate.fields.some((one) => one.key === via && isMemberReferenceField(one))) ?? pool[0];
  if (!registerScreen) return [];
  const viaField = registerScreen.fields.find((candidate) => candidate.key === via);
  return viaField && isMemberReferenceField(viaField)
    ? []
    : [{ message: '@core.marketplace/issue.package.nav.filter.viewer-via.member', messageParams: { id, key, via, screen: register } }];
};

/** O texto das pontas não depende da tela: confere-se também sobre a de uma dependência. */
const dayValueIssues = (term: UiNavDayFilter, id: string): LocalizedIssue[] =>
  [term.from, term.until]
    .filter((bound): bound is string => bound !== undefined && !isRelativeDay(bound))
    .map((value) => ({ message: '@core.marketplace/issue.package.nav.filter.day', messageParams: { id, key: term.key, value } }));

/** O termo de dia vale sobre o CAMPO de data — ele mesmo é as duas pontas, nunca o `<chave>:ate`. */
const dayFieldIssues = (screen: ScreenModuleTemplate, term: UiNavDayFilter, id: string): LocalizedIssue[] => {
  const field = screen.fields.find((candidate) => candidate.key === term.key);
  if (!field?.filterable) {
    return [{ message: '@core.marketplace/issue.package.nav.filter.not-filterable', messageParams: { id, key: term.key, screen: screen.key } }];
  }
  return field.type === 'date'
    ? []
    : [{ message: '@core.marketplace/issue.package.nav.filter.day-field', messageParams: { id, key: term.key } }];
};

/** O kernel mínimo de cada forma nova: o autor ouve o motivo de verdade, e não "forma errada". */
const kernelIssuesOf = (pkg: MarketplacePlugin, filter: readonly UiNavFilter[], id: string): LocalizedIssue[] => {
  const range = pkg.manifest?.kernel ?? '';
  const issues: LocalizedIssue[] = [];
  if (filter.some(isPresenceTerm) && !rangeExcludesBelow(range, NAV_FILTER_PRESENCE_SINCE_KERNEL)) {
    issues.push({ message: '@core.marketplace/issue.package.nav.filter.kernel', messageParams: { id, minimum: NAV_FILTER_PRESENCE_SINCE_KERNEL } });
  }
  // O kernel do `via` é posterior ao dos relativos: pedido ele, o outro já está pedido.
  if (filter.some((term) => viewerViaOf(term) !== null) && !rangeExcludesBelow(range, NAV_FILTER_VIEWER_VIA_SINCE_KERNEL)) {
    issues.push({ message: '@core.marketplace/issue.package.nav.filter.viewer-via.kernel', messageParams: { id, minimum: NAV_FILTER_VIEWER_VIA_SINCE_KERNEL } });
  } else if (filter.some(isRelativeTerm) && !rangeExcludesBelow(range, NAV_FILTER_RELATIVE_SINCE_KERNEL)) {
    issues.push({ message: '@core.marketplace/issue.package.nav.filter.relative-kernel', messageParams: { id, minimum: NAV_FILTER_RELATIVE_SINCE_KERNEL } });
  }
  return issues;
};

/**
 * Confere o filtro inicial de cada `ui.nav` (`filter`) contra a tela que o item abre.
 *
 * Um termo que a listagem não reconhece não falha em lugar nenhum: a lista abre inteira, e o
 * atalho deixa de mostrar o que o selo contou — que é o defeito que o `filter` existe para fechar.
 * Por isso a chave é recusada aqui, e não ignorada lá.
 *
 * Só a tela DESTE pacote é conferida campo a campo; a de uma dependência não tem os campos à vista
 * daqui, e o filtro sobre ela passa sem veredito.
 */
export const navFilterIssues = (pkg: MarketplacePlugin): LocalizedIssue[] =>
  (pkg.manifest?.contributes ?? []).flatMap((contribution, index): LocalizedIssue[] => {
    if (contribution?.point !== UI_NAV_POINT) return [];
    const metadata = contribution.metadata ?? {};
    const filter = metadata.filter;
    if (filter === undefined) return [];
    const id = String(contribution.id);
    const where = `contributes[${index}].filter`;

    if (!Array.isArray(filter) || filter.length === 0 || !filter.every(isTerm)) {
      return [{ message: '@core.marketplace/issue.package.nav.filter.shape', messageParams: { id, where } }];
    }

    const screenKey = text(metadata.screen);
    const sourceId = text(metadata.screenSourceId);
    if (screenKey === undefined && sourceId === undefined) {
      return [{ message: '@core.marketplace/issue.package.nav.filter.target', messageParams: { id, where } }];
    }

    const screen = (pkg.screens ?? []).find((candidate) =>
      screenKey !== undefined ? candidate.key === screenKey : templateSourceId(candidate) === sourceId);
    const kernelIssues = kernelIssuesOf(pkg, filter, id)
      .concat(filter.filter(isDayTerm).flatMap((term) => dayValueIssues(term, id)));
    if (!screen) return kernelIssues;

    return kernelIssues.concat(filter.flatMap((term): LocalizedIssue[] => {
      if (isPresenceTerm(term)) return presenceIssues(screen, term, id);
      if (isViewerTerm(term)) return viewerIssues(pkg, screen, term, id);
      if (isDayTerm(term)) return dayFieldIssues(screen, term, id);
      const field = filteredField(screen, term.key);
      if (!field) {
        return [{
          message: '@core.marketplace/issue.package.nav.filter.not-filterable',
          messageParams: { id, key: term.key, screen: screen.key },
        }];
      }
      const accepts = acceptedValues(field);
      if (!accepts) return [];
      return term.values
        .filter((value) => !accepts(value))
        .map((value) => ({
          message: '@core.marketplace/issue.package.nav.filter.value',
          messageParams: { id, key: term.key, value },
        }));
    }));
  });

/** As raízes do escopo do selo que não são campo do registro. */
const BADGE_RESERVED_ROOTS = new Set(['user']);

/**
 * Os campos de referência da tela que o `when` atravessa (`responsibleId.memberId` → `responsibleId`).
 * Só o primeiro salto decide: é ele que separa o kernel que navega do que lê um id e conta zero.
 */
export const badgeNavigatedFields = (when: string | undefined, screen: ScreenModuleTemplate): string[] => {
  const references = new Set(screen.fields.filter((field) => field.type === 'reference').map((field) => field.key));
  return [...new Set(extractFieldExpressionPaths(when)
    .map((path) => path.split('.'))
    .filter((segments) => segments.length > 1 && !BADGE_RESERVED_ROOTS.has(segments[0]) && references.has(segments[0]))
    .map((segments) => segments[0]))];
};

/**
 * O selo que atravessa uma referência num pacote que admite kernel anterior a
 * `NAV_BADGE_NAVIGATE_SINCE_KERNEL` (#164). Ali o `when` lê o id no lugar do registro, nunca casa, e o menu
 * mostra zero sem erro nenhum — o pior jeito de falhar, porque parece "nada pendente".
 *
 * Só a coleção que é tela DESTE pacote é conferida: a de uma dependência não tem os campos à vista, e um
 * caminho com ponto sobre ela pode ser um campo de objeto, que sempre funcionou.
 */
export const navBadgeIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const range = pkg.manifest?.kernel ?? '';
  if (rangeExcludesBelow(range, NAV_BADGE_NAVIGATE_SINCE_KERNEL)) return [];
  return (pkg.manifest?.contributes ?? []).flatMap((contribution): LocalizedIssue[] => {
    if (contribution?.point !== UI_NAV_POINT) return [];
    const badge = (contribution.metadata ?? {}).badge as { collection?: unknown; when?: unknown } | undefined;
    const collection = text(badge?.collection);
    const when = text(badge?.when);
    if (collection === undefined || when === undefined) return [];
    const screen = (pkg.screens ?? []).find((candidate) => candidate.key === collection);
    if (!screen) return [];
    const fields = badgeNavigatedFields(when, screen);
    return fields.length === 0 ? [] : [{
      message: '@core.marketplace/issue.package.nav.badge.navigate-kernel',
      messageParams: { id: String(contribution.id), key: fields.join(', '), minimum: NAV_BADGE_NAVIGATE_SINCE_KERNEL },
    }];
  });
};
