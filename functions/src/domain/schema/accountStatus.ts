// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/accountStatus.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * A conta DESATIVADA pelo administrador da instalação (#121). Ausente é ATIVA, sem migração.
 *
 * A desativação vale em três lugares, e cada um a lê onde já leria outra coisa:
 * - `users/{uid}.disabled` — é por ele que as regras deixam de reconhecer o `SYSTEM` desativado
 *   (`isSystemAdmin` já lê o documento) e que o navegador encerra a sessão na hora;
 * - `accountDisabled` em cada documento de membro, com `suspended: true` e `permissions: []` — a mesma
 *   marca do escritório suspenso, para as regras do Storage não lerem nada a mais;
 * - a conta no Firebase Auth, desligada e com os tokens de renovação revogados: nenhuma sessão nova
 *   começa, e a aberta morre quando o token de uma hora vencer.
 */
export const USER_DISABLED_FIELD = 'disabled';

/** O campo do documento de membro que diz que a suspensão dele vem da CONTA, e não do escritório. */
export const MEMBER_ACCOUNT_DISABLED_FIELD = 'accountDisabled';

export const accountDisabledOf = (data: unknown): boolean =>
  data !== null && typeof data === 'object' && (data as Record<string, unknown>)[USER_DISABLED_FIELD] === true;
