// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/plugin/installBatch.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * O lote de instalação (#59, fase 2) — o teto e os desfechos, num arquivo pequeno porque a ferramenta de
 * agente os publica no esquema e não pode arrastar a cadeia de instalação inteira por duas constantes.
 */

/** O teto de um lote: cada pacote pode ter 800 KB, e o corpo inteiro viaja numa chamada. */
export const INSTALL_BATCH_MAX_PACKAGES = 10;

export const INSTALL_BATCH_OUTCOMES = [
  'installed', 'updated', 'unchanged', 'would-install', 'would-update', 'refused', 'skipped',
] as const;

export type InstallBatchOutcome = (typeof INSTALL_BATCH_OUTCOMES)[number];
