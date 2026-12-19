// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginMobileScreen.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { mobileActionIssues } from '../../schema/ui/mobileActions';
import { mobileScreenIssues, readMobileScreen } from '../../schema/ui/mobileScreen';
import { mobileTemplateIssues } from '../../schema/ui/mobileTemplateIssues';
import { mobileCreateIssues } from '../../schema/ui/mobileCreateIssues';
import { cardLinkKernelIssues } from './pluginCardTemplates';
import type { LocalizedIssue } from './pluginReferences';

/**
 * Recusa a declaração de celular malformada. Instalada, ela só deixaria a tela fora do menu do celular
 * (`readMobileScreen`), e o autor procuraria o motivo na casca, e não no próprio pacote. O mesmo com a ação
 * que a tela não põe no registro: o botão não apareceria, calado, e com o desenho que aponta um campo que a
 * tela não tem. No pacote, `viewActionIds` são `templateId`.
 */
export const packageMobileScreenIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const actions = (pkg.actions ?? []).map((action) => ({ ...action, id: action.templateId }));
  return (pkg.screens ?? []).flatMap((screen, index) => {
    const where = `screens[${index}].mobile`;
    const malformed = mobileScreenIssues(screen.mobile, where);
    if (malformed.length > 0) return malformed;
    const fields = (screen.fields ?? []).map((field) => ({ key: field.key, type: field.type, multi: field.multi ?? null }));
    return [
      ...mobileActionIssues({ viewActionIds: screen.viewActionIds, mobile: readMobileScreen(screen.mobile) }, actions, where),
      ...mobileTemplateIssues(screen.mobile, fields, where),
      ...mobileCreateIssues(screen.mobile, screen.fields ?? [], where),
      ...cardLinkKernelIssues(pkg, screen.mobile?.card, `${where}.card`),
    ];
  });
};
