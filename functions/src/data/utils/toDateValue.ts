// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/data/utils/toDateValue.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * O carimbo do Firestore, reconhecido pela FORMA: o `Timestamp` do SDK do navegador e o do Admin SDK
 * são classes diferentes, e esta conversão roda nos dois lados desde que a instalação de extensão foi
 * para o servidor (#59). Um `instanceof` de um deles deixava o outro cair no fim, como data inválida.
 */
const hasToDate = (value: unknown): value is { toDate: () => Date } =>
  !!value && typeof value === 'object' && typeof (value as { toDate?: unknown }).toDate === 'function';

const isTimestampLike = (value: unknown): value is { seconds: number } =>
  !!value && typeof value === 'object' && typeof (value as { seconds?: unknown }).seconds === 'number';

/**
 * Converte para `Date` o que o Firestore devolve num campo de data — e também o que NÃO deveria
 * estar lá.
 *
 * Uma coleção pode ter mais de um escritor (a tela fixa, a tela declarada por extensão, uma
 * automação) e documentos gravados antes de a coerção de tipo existir. Um valor fora do formato não
 * pode derrubar a listagem inteira: a leitura normaliza `Timestamp`, `Date`, texto ISO ou
 * `aaaa-mm-dd` e mapa `{ seconds }`; qualquer outra coisa vira `null`, que toda tela já sabe tratar.
 */
export const toDateValue = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  if (hasToDate(value)) return value.toDate();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (isTimestampLike(value)) return new Date(value.seconds * 1000);
  if (typeof value === 'number') return new Date(value);
  if (typeof value === 'string') {
    const dayOnly = DATE_ONLY.exec(value.trim());
    if (dayOnly) return new Date(Number(dayOnly[1]), Number(dayOnly[2]) - 1, Number(dayOnly[3]));
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
};

/** Mesma normalização para os carimbos que a tela assume existir (`createdAt`, `updatedAt`). */
export const toDateValueOrNow = (value: unknown): Date => toDateValue(value) ?? new Date();
