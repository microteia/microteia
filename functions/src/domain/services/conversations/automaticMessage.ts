import type { ConversationContact, IConversationRepository, StoredConversationChannel } from '../../repositories/IConversationRepository';
import type { ConversationCredential, IConversationTransport } from '../../repositories/IConversationTransport';
import type { WatchCredentialDeps } from './watchCredential';
import { watchCredential } from './watchCredential';

export interface AutomaticMessageDeps extends WatchCredentialDeps {
  conversations: Pick<IConversationRepository, 'appendOutgoing' | 'settleOutgoing'>;
  transport: Pick<IConversationTransport, 'send'>;
}

/** Uma mensagem do próprio sistema. O `id` é fixo por motivo: o gatilho reentregue não a manda outra vez. */
export const sendAutomaticMessage = async (
  deps: AutomaticMessageDeps,
  channel: StoredConversationChannel,
  credential: ConversationCredential,
  to: { threadId: string; address: ConversationContact['address'] },
  message: { id: string; text: string; buttons?: { id: string; label: string }[] },
): Promise<void> => {
  const { id, text, buttons } = message;
  const appended = await deps.conversations.appendOutgoing(
    channel.tenantId, to.threadId,
    { id, direction: 'out', author: { kind: 'system', id: 'system', name: '' }, text, sentAt: deps.now() },
    () => ({ ok: true, patch: {} }),
  );
  if (!appended.ok || !appended.created) return;
  // Uma tentativa só: a resposta perdida no caminho pode ter chegado, e perguntar duas vezes é pior que não perguntar.
  const result = await watchCredential(deps, channel, credential, () => (
    deps.transport.send(credential, to.address, { text, ...(buttons ? { buttons } : {}) })
  )).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  await deps.conversations.settleOutgoing(channel.tenantId, appended.thread, id, result);
};
