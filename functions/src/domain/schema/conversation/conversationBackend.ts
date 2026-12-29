// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/conversation/conversationBackend.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * As Cloud Functions das CONVERSAS (#178) — o contrato entre o `functions/src/index.ts` que as exporta, o
 * `manifest.backend.functions` da extensão que as reivindica e o portão que pergunta se alguma extensão
 * instalada as reivindica. Mesmo papel de `assistantBackend.ts`.
 */
export const CONVERSATION_WEBHOOK_FUNCTION = 'conversationWebhook';
export const CONVERSATION_PROCESS_FUNCTION = 'onConversationEvent';
export const CONVERSATION_MANAGE_FUNCTION = 'manageConversations';
export const CONVERSATION_SWEEP_FUNCTION = 'sweepConversations';

export const CONVERSATION_BACKEND_FUNCTIONS: readonly string[] = [
  CONVERSATION_WEBHOOK_FUNCTION,
  CONVERSATION_PROCESS_FUNCTION,
  CONVERSATION_MANAGE_FUNCTION,
  CONVERSATION_SWEEP_FUNCTION,
];
