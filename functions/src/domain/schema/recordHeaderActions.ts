// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/recordHeaderActions.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/recordHeaderActions.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * As ações do cabeçalho do registro (`viewActionIds`), na ordem dele, indexadas pela `key` — é por ela que o
 * portal e o celular escolhem as suas. Duas com a mesma chave: vale a primeira, como no cabeçalho, que as
 * desenha nessa ordem.
 */
export const headerActionsByKey = <T extends { id: string; key: string }>(
  screen: { viewActionIds?: readonly string[] | null },
  actions: readonly T[],
): Map<string, T> => {
  const byId = new Map(actions.map((action) => [action.id, action]));
  const byKey = new Map<string, T>();
  for (const id of screen.viewActionIds ?? []) {
    const action = byId.get(id);
    if (action && !byKey.has(action.key)) byKey.set(action.key, action);
  }
  return byKey;
};
