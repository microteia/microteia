import type { ConversationListQuery } from '../repositories/IConversationService';
import type { ConversationThread, ConversationThreadStatus } from '../schema/conversation/conversation';

/** Onde a conversa está, para quem olha a lista. `mine` e `others` são a mesma situação gravada. */
export const CONVERSATION_SITUATIONS = ['mine', 'queue', 'others', 'closed'] as const;
export type ConversationSituation = (typeof CONVERSATION_SITUATIONS)[number];

export interface ConversationInboxFilter {
  /** Vazio não filtra, como em toda listagem. */
  situations: readonly ConversationSituation[];
  channelIds: readonly string[];
  tagIds: readonly string[];
  search: string;
}

/** O `in` da situação e o `array-contains-any` das etiquetas se multiplicam, e o Firestore para em 30. */
const MAX_TAGS_IN_QUERY = 10;

export const conversationSituation = (
  { status, assigneeId }: Pick<ConversationThread, 'status' | 'assigneeId'>, userId: string,
): ConversationSituation => {
  if (status === 'closed') return 'closed';
  if (status === 'queued') return 'queue';
  return assigneeId === userId ? 'mine' : 'others';
};

/**
 * As consultas que trazem o que o filtro pede. São duas só quando a pessoa quer as DELA sem as dos outros:
 * "minhas ou na fila" não cabe numa consulta sem trazer as de todo mundo.
 */
export const planConversationQueries = (
  { situations, tagIds }: Pick<ConversationInboxFilter, 'situations' | 'tagIds'>, userId: string, max: number,
): ConversationListQuery[] => {
  const asked = new Set(situations.length > 0 ? situations : CONVERSATION_SITUATIONS);
  const statuses: ConversationThreadStatus[] = [
    ...(asked.has('queue') ? ['queued' as const] : []),
    ...(asked.has('others') ? ['human' as const] : []),
    ...(asked.has('closed') ? ['closed' as const] : []),
  ];
  const shared = { tagIds: tagIds.length <= MAX_TAGS_IN_QUERY ? tagIds : [], max };
  return [
    ...(statuses.length > 0 ? [{ statuses, assigneeId: null, ...shared }] : []),
    ...(asked.has('mine') && !asked.has('others') ? [{ statuses: ['human' as const], assigneeId: userId, ...shared }] : []),
  ];
};

export interface ConversationPage {
  threads: readonly ConversationThread[];
  max: number;
}

const isFull = (page: ConversationPage): boolean => page.threads.length >= page.max;

/**
 * As páginas das consultas numa lista só, da mais recente para a mais antiga. Uma página cheia não diz nada do que
 * vem depois da última linha dela: mostrar o que a OUTRA trouxe dali para trás esconderia um buraco no meio da lista.
 */
export const mergeConversationPages = (pages: readonly ConversationPage[]): { threads: ConversationThread[]; hasMore: boolean } => {
  const full = pages.filter(isFull);
  const reach = Math.max(0, ...full.map((page) => page.threads[page.threads.length - 1]?.lastMessageAt ?? 0));
  const byId = new Map(pages.flatMap((page) => page.threads).map((thread) => [thread.id, thread]));
  return {
    threads: [...byId.values()].filter((thread) => thread.lastMessageAt >= reach).sort((left, right) => right.lastMessageAt - left.lastMessageAt),
    hasMore: full.length > 0,
  };
};

const normalize = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const digitsOf = (text: string): string => text.replace(/\D/g, '');

/** Tudo o que o filtro pede, inclusive o que a consulta já resolveu: a etiqueta tirada agora sai da lista na hora. */
export const matchesConversationFilter = (
  thread: ConversationThread, { situations, channelIds, tagIds, search }: ConversationInboxFilter, userId: string,
): boolean => {
  if (situations.length > 0 && !situations.includes(conversationSituation(thread, userId))) return false;
  if (channelIds.length > 0 && !channelIds.includes(thread.channelId)) return false;
  if (tagIds.length > 0 && !tagIds.some((id) => thread.tagIds?.includes(id))) return false;
  const term = normalize(search.trim());
  if (!term) return true;
  const digits = digitsOf(term);
  return normalize(`${thread.contactName}\n${thread.preview}`).includes(term)
    || (digits !== '' && digits.length === term.replace(/[\s()+-]/g, '').length && digitsOf(thread.contactPhone ?? '').includes(digits));
};
