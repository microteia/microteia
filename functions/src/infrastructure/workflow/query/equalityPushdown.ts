/** O teto de valores de um `in` do Firestore — e de disjunções numa consulta inteira. */
export const FIRESTORE_IN_LIMIT = 30;

export type PushdownPrimitive = string | number | boolean;

const primitiveKind = (value: unknown): 'string' | 'number' | 'boolean' | null => {
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  return typeof value === 'number' && Number.isFinite(value) ? 'number' : null;
};

/**
 * A LISTA de uma resposta na forma que o banco aceita, ou `null` quando ela tem de ficar em memória.
 *
 * O seletor de registro responde sempre com lista — `['id']` mesmo com um só escolhido —, e por isso
 * a pergunta mais comum de um relatório ("deste cliente") ficava fora do banco: varria o teto da
 * coleção inteira e voltava parcial (#86).
 *
 * Só desce a lista cujos valores são todos do MESMO tipo primitivo (e do tipo que o campo guarda,
 * quando quem chama o sabe): o Firestore compara tipos de forma estrita, e a memória não — lá `5` é
 * igual a `"5"`. Uma lista que o banco respondesse diferente da memória perderia registros calada.
 * Vazia ou acima do teto do `in`, também fica: a primeira o banco recusa, e a segunda pediria lotes.
 */
export const pushableList = (
  values: readonly unknown[],
  stored?: 'string' | 'number' | 'boolean' | null,
): PushdownPrimitive[] | null => {
  if (stored === null) return null;
  const distinct = [...new Set(values)];
  if (distinct.length === 0 || distinct.length > FIRESTORE_IN_LIMIT) return null;
  const kind = primitiveKind(distinct[0]);
  if (kind === null || (stored !== undefined && kind !== stored)) return null;
  return distinct.every((value) => primitiveKind(value) === kind) ? (distinct as PushdownPrimitive[]) : null;
};
