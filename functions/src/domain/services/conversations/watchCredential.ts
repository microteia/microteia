import type { IConversationChannelRepository } from '../../repositories/IConversationRepository';
import type { ConversationCredential } from '../../repositories/IConversationTransport';
import { ConversationTransportError } from '../../repositories/IConversationTransport';

export interface WatchCredentialDeps {
  channels: Pick<IConversationChannelRepository, 'markCredentialRefused'>;
  warn: (message: string, detail?: unknown) => void;
  now: () => number;
}

/**
 * Fala com o provedor e, se ele recusar o TOKEN, deixa isso escrito no canal: sem a marca, o vencimento só
 * aparecia no log do servidor, e a equipe via um arquivo que nunca termina de chegar.
 */
export const watchCredential = async <T>(
  deps: WatchCredentialDeps,
  channel: { tenantId: string; id: string },
  credential: ConversationCredential,
  talk: () => Promise<T>,
): Promise<T> => {
  try {
    return await talk();
  } catch (error) {
    if (error instanceof ConversationTransportError && error.isCredentialRefused) {
      // Não conseguir marcar não pode trocar o erro de quem chamou.
      await deps.channels.markCredentialRefused(channel.tenantId, channel.id, credential.accessToken, deps.now())
        .catch((failure: unknown) => deps.warn(`[conversations] Canal ${channel.id} sem a marca de credencial recusada:`, failure));
    }
    throw error;
  }
};
