// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginMobileScreen.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { mobileScreenIssues } from '../../schema/ui/mobileScreen';
import type { LocalizedIssue } from './pluginReferences';

/**
 * Recusa a declaração de celular malformada. Instalada, ela só deixaria a tela fora do menu do celular
 * (`readMobileScreen`), e o autor procuraria o motivo na casca, e não no próprio pacote.
 */
export const packageMobileScreenIssues = (pkg: MarketplacePlugin): LocalizedIssue[] =>
  (pkg.screens ?? []).flatMap((screen, index) => mobileScreenIssues(screen.mobile, `screens[${index}].mobile`));
