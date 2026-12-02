// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginRollups.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import {
  PATCHED_ROLLUPS_SINCE_KERNEL,
  ROLLUP_LEGACY_MAX_PER_SCREEN,
  ROLLUP_WIDER_LIMIT_SINCE_KERNEL,
  ROLLUPS_SINCE_KERNEL,
  rollupFieldInfoOf,
  rollupIssues,
} from '../../schema/rollupSpec';
import type { LocalizedIssue } from './pluginReferences';

/**
 * Os rollups das telas do pacote e dos complementos dele: a forma e o `kernel`.
 *
 * A forma é recusada aqui porque, na tela instalada, o rollup inválido só sai de cena (`readRollups`) —
 * e o relatório que o lê acharia zero grupos, sem ninguém saber por quê.
 *
 * O `kernel` é de GARANTIA: um kernel anterior descarta a chave ao materializar a tela, e o relatório
 * que a extensão traz sobre o rollup não teria o que ler.
 *
 * O complemento (#104) é conferido contra os campos DELE, e o campo que não está ali passa sem veredito:
 * ele agrupa também pelos da tela alvo, que é de outro pacote. A conferência com a tela alvo à vista é do
 * diretório de autoria (`patchedRollupFindings`), que enxerga as irmãs.
 */
export const packageRollupIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const declaring = (pkg.screens ?? []).filter((screen) => Array.isArray(screen.rollups) && screen.rollups.length > 0);
  const patching = (pkg.screenPatches ?? []).filter((patch) => Array.isArray(patch.rollups) && patch.rollups.length > 0);
  // Um kernel anterior ao teto maior manteria só os primeiros e descartaria o resto em silêncio.
  const wide = (pkg.screens ?? []).find((screen) => (screen.rollups ?? []).length > ROLLUP_LEGACY_MAX_PER_SCREEN);

  const shape = [
    ...(pkg.screens ?? []).flatMap((screen, index) =>
      rollupIssues(screen.rollups, (screen.fields ?? []).map(rollupFieldInfoOf), `screens[${index}].rollups`)),
    ...(pkg.screenPatches ?? []).flatMap((patch, index) =>
      rollupIssues(patch.rollups, (patch.fields ?? []).map(rollupFieldInfoOf), `screenPatches[${index}].rollups`, {
        unknownFieldsPass: true,
      })),
  ].map(({ message, messageParams }) => ({ message, messageParams }));

  // A posse é carimbada pela instalação. Escrita à mão, faria o rollup da própria tela parecer de
  // complemento — e a atualização seguinte o preservaria em vez de trocá-lo.
  const stamped = [
    ...(pkg.screens ?? []).flatMap((screen, index) =>
      (screen.rollups ?? []).flatMap((rollup, at) => (rollup?.ownerPluginId !== undefined ? [`screens[${index}].rollups[${at}]`] : []))),
    ...(pkg.screenPatches ?? []).flatMap((patch, index) =>
      (patch.rollups ?? []).flatMap((rollup, at) => (rollup?.ownerPluginId !== undefined ? [`screenPatches[${index}].rollups[${at}]`] : []))),
  ].map((where) => ({ message: '@core.marketplace/issue.rollup.owner', messageParams: { where } }));

  const kernel: LocalizedIssue[] = [
    ...(declaring.length > 0 && !rangeExcludesBelow(pkg.manifest.kernel ?? '', ROLLUPS_SINCE_KERNEL)
      ? [{
        message: '@core.marketplace/issue.rollup.kernel',
        messageParams: { screen: declaring[0].key, minimum: ROLLUPS_SINCE_KERNEL },
      }]
      : []),
    ...(wide && !rangeExcludesBelow(pkg.manifest.kernel ?? '', ROLLUP_WIDER_LIMIT_SINCE_KERNEL)
      ? [{
        message: '@core.marketplace/issue.rollup.limit-kernel',
        messageParams: {
          screen: wide.key,
          count: String((wide.rollups ?? []).length),
          legacy: String(ROLLUP_LEGACY_MAX_PER_SCREEN),
          minimum: ROLLUP_WIDER_LIMIT_SINCE_KERNEL,
        },
      }]
      : []),
    ...(patching.length > 0 && !rangeExcludesBelow(pkg.manifest.kernel ?? '', PATCHED_ROLLUPS_SINCE_KERNEL)
      ? [{
        message: '@core.marketplace/issue.rollup.patch-kernel',
        messageParams: { screen: patching[0].target, minimum: PATCHED_ROLLUPS_SINCE_KERNEL },
      }]
      : []),
  ];

  return [...shape, ...stamped, ...kernel];
};
