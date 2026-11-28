// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/data/mappers/firestoreDate.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * As datas que um documento do Firestore traz, lidas sem depender de QUAL SDK o leu (#59).
 *
 * O `Timestamp` do SDK do navegador e o do Admin SDK são classes diferentes, e um `instanceof` de um
 * deles não reconhece o outro. Os mapeadores de documento passaram a ser os mesmos nos dois lados —
 * é o que faz a instalação no servidor enxergar um artefato como a tela o enxerga —, e por isso a data
 * é reconhecida pela FORMA: quem tem `toDate()` é um carimbo.
 */
const hasToDate = (value: unknown): value is { toDate: () => Date } =>
  !!value && typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function';

/** O carimbo vira `Date`; o resto passa como veio — o comportamento dos mapeadores de artefato. */
export const timestampToDate = (value: unknown): Date => (hasToDate(value) ? value.toDate() : (value as Date));

/** Como `timestampToDate`, e o ausente vira agora — o dos mapeadores de listas, etiquetas e migrações. */
export const timestampToDateOrNow = (value: unknown): Date =>
  hasToDate(value) ? value.toDate() : ((value as Date | undefined) ?? new Date());
