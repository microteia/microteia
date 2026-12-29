import type { ConversationThread } from '../../schema/conversation/conversation';
import { isOpenThread } from '../../schema/conversation/conversation';

export type ConversationChoice = { action: 'continue' | 'new'; threadId: string };

export const conversationChoiceId = ({ action, threadId }: ConversationChoice): string => `thread:${action}:${threadId}`;

export const parseConversationChoice = (id: string | null): ConversationChoice | null => {
  const match = /^thread:(continue|new):([A-Za-z0-9]{1,64})$/.exec(id ?? '');
  return match ? { action: match[1] as ConversationChoice['action'], threadId: match[2] } : null;
};

export type ConversationRoute =
  | { kind: 'open'; threadId: string; settlesContinuation: boolean }
  | { kind: 'reopen'; threadId: string }
  /** A provisória volta a ser a anterior: as mensagens dela mudam de lugar e ela deixa de existir. */
  | { kind: 'merge'; from: string; into: string }
  | { kind: 'new'; continuationOf: string | null };

export interface RoutingFacts {
  open: ConversationThread | null;
  last: ConversationThread | null;
  /** A conversa da mensagem citada, quando ela é deste contato. */
  quoted: ConversationThread | null;
  choice: ConversationChoice | null;
  now: number;
  continueWithinMs: number;
}

/**
 * De que atendimento é a mensagem que chegou. Quem escreve não vê conversas separadas — vê uma tela só —, e
 * por isso a regra é a que ela esperaria:
 *
 * 1. a resposta aos nossos botões decide o que a provisória é;
 * 2. havendo conversa aberta, é dela — nunca há duas;
 * 3. citar uma mensagem de conversa encerrada a reabre;
 * 4. encerrada há pouco, nasce uma provisória e a pessoa diz qual é. A mensagem fica à vista da equipe
 *    enquanto ela não responde: esperar a resposta para mostrá-la a esconderia de quem atende;
 * 5. senão, é outra.
 */
export const routeInbound = ({ open, last, quoted, choice, now, continueWithinMs }: RoutingFacts): ConversationRoute => {
  if (open) {
    const settles = choice !== null && choice.threadId === open.id && open.continuationOf !== null;
    // Já com alguém: juntar tiraria a conversa das mãos de quem a assumiu.
    if (settles && choice.action === 'continue' && open.status === 'queued' && last && last.id === open.continuationOf && !isOpenThread(last.status)) {
      return { kind: 'merge', from: open.id, into: last.id };
    }
    return { kind: 'open', threadId: open.id, settlesContinuation: settles };
  }
  if (quoted && !isOpenThread(quoted.status)) return { kind: 'reopen', threadId: quoted.id };
  const recent = last !== null && last.closedAt !== null && now - last.closedAt < continueWithinMs;
  return { kind: 'new', continuationOf: recent ? last.id : null };
};
