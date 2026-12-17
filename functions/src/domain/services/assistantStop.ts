import type { AssistantConversationRecord } from '../schema/assistant/assistantConversation';

/**
 * O que o botão Parar grava na conversa (#161). Parar é um PEDIDO gravado, que a execução em andamento
 * escuta, e não o fechar da conexão: na function publicada, o servidor não fica sabendo que o cliente saiu.
 *
 * `null` = nada a parar. Marcar uma conversa parada deixaria o pedido esperando a próxima pergunta. E a
 * trava vencida é de uma execução que morreu: ninguém vai escutar, então a conversa é solta aqui mesmo.
 */
export const assistantStopPatch = (
  conversation: Pick<AssistantConversationRecord, 'status' | 'leaseUntil'>,
  now: number,
): Partial<AssistantConversationRecord> | null => {
  if (conversation.status !== 'running') return null;
  return (conversation.leaseUntil ?? 0) > now ? { stopRequested: true } : { status: 'idle', leaseUntil: null };
};
