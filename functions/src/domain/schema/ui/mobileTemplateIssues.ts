// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/mobileTemplateIssues.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import { CARD_NODE_TYPES, isCardContainerType, isPlainCardObject } from './cardTemplate';
import { cardTemplateIssues, templateBodyIssues } from './cardTemplateIssues';
import type { CardTemplateFieldInfo, CardTemplateIssue, TemplateDialect } from './cardTemplateIssues';
import { MOBILE_CARD_EXCLUDED_NODE_TYPES, MOBILE_DETAIL_NODE_TYPES, isMobileDetailContainerType } from './mobileTemplate';

const CARD_DIALECT: TemplateDialect = {
  types: CARD_NODE_TYPES,
  isContainer: isCardContainerType,
  excluded: { types: MOBILE_CARD_EXCLUDED_NODE_TYPES, message: '@core.records/mobile.issue.card-node' },
  link: true,
};

const DETAIL_DIALECT: TemplateDialect = {
  types: MOBILE_DETAIL_NODE_TYPES,
  isContainer: isMobileDetailContainerType,
  excluded: {
    types: CARD_NODE_TYPES.filter((type) => !(MOBILE_DETAIL_NODE_TYPES as readonly string[]).includes(type)),
    message: '@core.records/mobile.issue.detail-node',
  },
};

/** O arranjo da lista, que no celular não há o que escolher: calado, o autor esperaria por uma grade. */
const ARRANGEMENT_KEYS = ['layout', 'minWidth'] as const;

const isSet = (value: unknown): boolean => value !== undefined && value !== null;

const drawn = (raw: unknown, where: string, check: (template: Record<string, unknown>) => CardTemplateIssue[]): CardTemplateIssue[] => {
  if (!isSet(raw)) return [];
  // Sem corpo não há desenho, e o kernel mostraria o padrão sem dizer nada.
  if (!isPlainCardObject(raw) || !isSet(raw.body) || (Array.isArray(raw.body) && raw.body.length === 0)) {
    return [{ message: '@core.records/mobile.issue.template', messageParams: { where } }];
  }
  return check(raw);
};

export const mobileCardIssues = (raw: unknown, fields: readonly CardTemplateFieldInfo[], where = 'mobile.card'): CardTemplateIssue[] =>
  drawn(raw, where, (card) => {
    const arrangement = ARRANGEMENT_KEYS.filter((key) => isSet(card[key]));
    if (arrangement.length > 0) {
      return arrangement.map((key) => ({ message: '@core.records/mobile.issue.card-arrangement', messageParams: { where: `${where}.${key}` } }));
    }
    return cardTemplateIssues(card, fields, where, CARD_DIALECT);
  });

export const mobileDetailIssues = (raw: unknown, fields: readonly CardTemplateFieldInfo[], where = 'mobile.detail'): CardTemplateIssue[] =>
  drawn(raw, where, (detail) => templateBodyIssues(detail.body, fields, `${where}.body`, DETAIL_DIALECT));

/**
 * O que está ERRADO nos desenhos do celular, para quem ainda pode corrigir: o Form Design antes de gravar e
 * o `check` do pacote. A leitura (`readMobileCard`, `readMobileDetail`) é tolerante, e o pedaço descartado só
 * faltaria na tela de quem instalou.
 */
export const mobileTemplateIssues = (
  raw: unknown,
  fields: readonly CardTemplateFieldInfo[],
  where = 'mobile',
): CardTemplateIssue[] => (isPlainCardObject(raw)
  ? [...mobileCardIssues(raw.card, fields, `${where}.card`), ...mobileDetailIssues(raw.detail, fields, `${where}.detail`)]
  : []);
