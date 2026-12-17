/**
 * A conversa do assistente que estava aberta, guardada NO APARELHO por pessoa e por escritório — a mesma
 * decisão da sessão de abas (`workspaceSession.ts`). O celular descarta o app em segundo plano e o recarrega
 * na volta: quem não fechou a conversa não pode encontrar outra no lugar dela.
 *
 * Só o id. O texto da conversa é dado do escritório e continua no Firestore, lido pelas regras.
 */
const STORAGE_PREFIX = 'microteia:assistant:';

/** Depois disso a pessoa voltou para outro assunto, e continuar a conversa mandaria ao modelo tudo o que veio antes. */
export const OPEN_CONVERSATION_TTL_MS = 12 * 60 * 60 * 1000;

export const loadOpenConversation = (scope: string | null, now: number): string | null => {
  if (!scope) return null;
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(`${STORAGE_PREFIX}${scope}`) ?? 'null');
    if (typeof stored !== 'object' || stored === null || !('id' in stored) || !('at' in stored)) return null;
    const { id, at } = stored;
    return typeof id === 'string' && id !== '' && typeof at === 'number' && now - at < OPEN_CONVERSATION_TTL_MS ? id : null;
  } catch {
    return null;
  }
};

/** `null` esquece: a pessoa começou outra, ou apagou a que estava aberta. */
export const saveOpenConversation = (scope: string | null, id: string | null, now: number): void => {
  if (!scope) return;
  try {
    if (id) window.localStorage.setItem(`${STORAGE_PREFIX}${scope}`, JSON.stringify({ id, at: now }));
    else window.localStorage.removeItem(`${STORAGE_PREFIX}${scope}`);
  } catch {
    // Sem armazenamento, a conversa continua no histórico — só não reabre sozinha.
  }
};
