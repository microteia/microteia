// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginCardTemplates.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { CARD_FIELD_LINK_SINCE_KERNEL, cardBodyDeclaresLink, isPlainCardObject } from '../../schema/ui/cardTemplate';
import { cardTemplateIssues } from '../../schema/ui/cardTemplateIssues';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import type { LocalizedIssue } from './pluginReferences';

/**
 * Recusa o pacote cujo cartão de listagem não se sustenta: nó que o kernel não conhece, campo que a
 * tela não tem, ícone fora do catálogo, expressão que não parseia. Na tela instalada esses defeitos
 * não quebrariam nada — `readCardTemplate` os descarta —, e é justamente por isso que a recusa mora
 * aqui: descartado em silêncio, o pedaço do cartão só faltaria na tela de quem instalou.
 */
export const packageCardTemplateIssues = (pkg: MarketplacePlugin): LocalizedIssue[] =>
  (pkg.screens ?? []).flatMap((screen, index) => [
    ...cardTemplateIssues(
      screen.cardTemplate,
      (screen.fields ?? []).map((field) => ({ key: field.key, type: field.type, multi: field.multi ?? null })),
      `screens[${index}].cardTemplate`,
    ),
    ...cardLinkKernelIssues(pkg, screen.cardTemplate, `screens[${index}].cardTemplate`),
  ]);

/**
 * O `link` de um `field` (#170) num kernel que não o conhece não falha: o campo vira texto, e o toque nele
 * abre o registro do CARTÃO — o contrário do declarado, sem aviso nenhum. Por isso a faixa de kernel que o
 * admite é recusa, e não nota. Vale para o cartão da listagem e para o do celular (`mobile.card`).
 */
export const cardLinkKernelIssues = (pkg: MarketplacePlugin, template: unknown, where: string): LocalizedIssue[] =>
  isPlainCardObject(template) && cardBodyDeclaresLink(template.body)
    && !rangeExcludesBelow(pkg.manifest?.kernel ?? '', CARD_FIELD_LINK_SINCE_KERNEL)
    ? [{ message: '@core.marketplace/issue.card-template.link-kernel', messageParams: { where, minimum: CARD_FIELD_LINK_SINCE_KERNEL } }]
    : [];
