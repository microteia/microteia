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

/**
 * A ordem das dependências DECLARADAS dentro de um lote; o que fica de fora é ciclo. Dependência fora do
 * lote não pesa: ou já está instalada, ou o pacote entra pendente até ela chegar. Entre pacotes sem
 * relação vale a ordem em que chegaram, para que o relatório seja previsível.
 *
 * Mora aqui, e não no caso de uso, porque o `microteia-plugin order` a roda offline sobre o `dist/`: é a
 * MESMA função, e por isso a ordem que o CI envia é a que o servidor aplicaria. Basta o `dependencies`,
 * porque o `check` recusa a referência a artefato de outra extensão que não esteja declarada ali.
 */
export const batchDependencyOrder = <T>(
  items: readonly T[],
  idOf: (item: T) => string,
  dependenciesOf: (item: T) => readonly string[],
): { order: T[]; cyclic: T[] } => {
  const ids = new Set(items.map(idOf));
  const done = new Set<string>();
  const order: T[] = [];
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const item of items) {
      const id = idOf(item);
      if (done.has(id)) continue;
      if (dependenciesOf(item).some((dependency) => ids.has(dependency) && !done.has(dependency))) continue;
      done.add(id);
      order.push(item);
      progressed = true;
    }
  }
  return { order, cyclic: items.filter((item) => !done.has(idOf(item))) };
};

/**
 * Chamadas consecutivas de até `max` pacotes. Cortar uma ordem de dependências em pedaços não a quebra:
 * toda dependência de um pacote está na mesma chamada ou numa anterior.
 */
export const installCalls = <T>(order: readonly T[], max: number = INSTALL_BATCH_MAX_PACKAGES): T[][] => {
  const calls: T[][] = [];
  for (let index = 0; index < order.length; index += max) calls.push(order.slice(index, index + max));
  return calls;
};
