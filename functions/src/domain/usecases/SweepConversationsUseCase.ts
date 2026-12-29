import type { IConversationChannelRepository, IConversationRepository } from '../repositories/IConversationRepository';
import type { ConversationPolicy } from '../schema/conversation/conversation';

export interface SweepConversationsDeps {
  channels: Pick<IConversationChannelRepository, 'tenantIds'>;
  conversations: Pick<IConversationRepository, 'purgeThreadsBefore' | 'purgeEventsBefore'>;
  policy: (tenantId: string) => Promise<ConversationPolicy>;
  /** Em exclusão: quem apaga tudo é a varredura dela. */
  isGone: (tenantId: string) => Promise<boolean>;
  warn: (message: string, detail?: unknown) => void;
  now: () => number;
}

const THREADS_PER_PASS = 20;
const EVENTS_PER_PASS = 400;
/** O evento que sobrou na fila já esgotou as tentativas; fica uma semana para quem for investigar. */
const EVENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type SweepConversationsUseCase = { execute: (budgetMs: number) => Promise<{ threads: number; events: number }> };

/**
 * A retenção vale também no escritório suspenso e no que desligou a extensão: o prazo foi prometido a quem
 * escreveu, e não depende de o escritório continuar usando o recurso.
 */
export const makeSweepConversationsUseCase = (deps: SweepConversationsDeps): SweepConversationsUseCase => ({
  execute: async (budgetMs) => {
    const startedAt = deps.now();
    const inBudget = (): boolean => deps.now() - startedAt < budgetMs;
    const total = { threads: 0, events: 0 };
    for (const tenantId of await deps.channels.tenantIds()) {
      if (!inBudget()) break;
      try {
        if (await deps.isGone(tenantId)) continue;
        const { retentionMs } = await deps.policy(tenantId);
        let removed: number;
        do {
          removed = await deps.conversations.purgeThreadsBefore(tenantId, startedAt - retentionMs, THREADS_PER_PASS);
          total.threads += removed;
        } while (removed === THREADS_PER_PASS && inBudget());
        do {
          removed = await deps.conversations.purgeEventsBefore(tenantId, startedAt - EVENT_RETENTION_MS, EVENTS_PER_PASS);
          total.events += removed;
        } while (removed === EVENTS_PER_PASS && inBudget());
      } catch (error) {
        deps.warn(`[conversations] retention failed for tenant ${tenantId}:`, error);
      }
    }
    return total;
  },
});
