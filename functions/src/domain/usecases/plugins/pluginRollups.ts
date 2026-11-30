// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginRollups.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import { ROLLUPS_SINCE_KERNEL, rollupFieldInfoOf, rollupIssues } from '../../schema/rollupSpec';
import type { LocalizedIssue } from './pluginReferences';

/**
 * Os rollups das telas do pacote: a forma e o `kernel`.
 *
 * A forma é recusada aqui porque, na tela instalada, o rollup inválido só sai de cena (`readRollups`) —
 * e o relatório que o lê acharia zero grupos, sem ninguém saber por quê.
 *
 * O `kernel` é de GARANTIA: um kernel anterior descarta a chave ao materializar a tela, e o relatório
 * que a extensão traz sobre o rollup não teria o que ler.
 */
export const packageRollupIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const declaring = (pkg.screens ?? []).filter((screen) => Array.isArray(screen.rollups) && screen.rollups.length > 0);

  const shape = (pkg.screens ?? []).flatMap((screen, index) =>
    rollupIssues(
      screen.rollups,
      (screen.fields ?? []).map(rollupFieldInfoOf),
      `screens[${index}].rollups`,
    ).map(({ message, messageParams }) => ({ message, messageParams })),
  );

  const kernel = declaring.length > 0 && !rangeExcludesBelow(pkg.manifest.kernel ?? '', ROLLUPS_SINCE_KERNEL)
    ? [{
      message: '@core.marketplace/issue.rollup.kernel',
      messageParams: { screen: declaring[0].key, minimum: ROLLUPS_SINCE_KERNEL },
    }]
    : [];

  return [...shape, ...kernel];
};
