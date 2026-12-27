import { onCall, HttpsError } from 'firebase-functions/v2/https';
import type { AssistantSkillCommand } from '../../domain/schema/assistant/assistantConversation';
import { ASSISTANT_TITLE_MAX_CHARS, ASSISTANT_USE_PERMISSION } from '../../domain/schema/assistant/assistantConversation';
import { getDI } from '../di/container';
import { assistantSession, assistantSkills } from '../agent/assistantSession';
import { requireMemberSession, requirePermission } from './shared/requirePermission';

const REGION = 'southamerica-east1';

interface AssistantConversationRequest {
  tenantId: string;
  conversationId: string;
  action: 'rename' | 'delete' | 'stop' | 'skills';
  title?: string;
}

/**
 * Renomear, apagar e PARAR (#161) uma conversa do assistente. Callable, e não escrita direta do cliente, porque a
 * regra fecha a coleção para escrita: a conversa tem trava, contadores e uma subcoleção, e apagar
 * pelo cliente deixaria as mensagens órfãs.
 *
 * Só exige ser DONO, e não `assistant.use`: quem perdeu a permissão continua podendo limpar o que é
 * seu — o mesmo critério dos relatórios pessoais.
 *
 * `skills` (#174) não é de conversa nenhuma: é a lista que a tela oferece depois da barra, e pede
 * `assistant.use`. Vem do servidor porque a pessoa não lê no banco as skills da organização que a alcançam. Fica
 * aqui, e não numa function nova, para não custar a cada instalação mais uma no ar.
 */
export const assistantConversation = onCall(
  { region: REGION, cors: true },
  async (request): Promise<{ ok: true; skills?: AssistantSkillCommand[] }> => {
    if (!request.auth) throw new HttpsError('unauthenticated', '@core.automation/handler.unauthenticated');
    const raw = (request.data ?? {}) as Partial<AssistantConversationRequest>;
    const tenantId = typeof raw.tenantId === 'string' ? raw.tenantId.trim() : '';
    if (raw.action === 'skills' && tenantId) {
      const permissions = await requirePermission(tenantId, request.auth, ASSISTANT_USE_PERMISSION);
      return { ok: true, skills: await assistantSkills(assistantSession(tenantId, request.auth.uid, permissions)) };
    }
    const conversationId = typeof raw.conversationId === 'string' ? raw.conversationId.trim() : '';
    if (!tenantId || !conversationId || (raw.action !== 'rename' && raw.action !== 'delete' && raw.action !== 'stop')) {
      throw new HttpsError('invalid-argument', '@core.assistant/error.invalid-request');
    }

    await requireMemberSession(tenantId, request.auth);
    const repository = getDI().getAssistantConversationRepository();
    if (raw.action === 'stop') {
      if (!(await repository.requestStop(tenantId, conversationId, request.auth.uid, Date.now()))) {
        throw new HttpsError('not-found', '@core.assistant/error.not-found');
      }
      return { ok: true };
    }
    const conversation = await repository.get(tenantId, conversationId);
    if (!conversation || conversation.ownerId !== request.auth.uid) {
      throw new HttpsError('not-found', '@core.assistant/error.not-found');
    }

    if (raw.action === 'delete') {
      // Os arquivos primeiro (#162): apagada a conversa, ninguém mais saberia quais eram.
      if (conversation.hasFiles) {
        const uploadIds = await repository.uploadIds(tenantId, conversationId);
        await getDI().getAssistantUploadStore().remove(tenantId, request.auth.uid, uploadIds);
      }
      await repository.remove(tenantId, conversationId);
      return { ok: true };
    }

    const title = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim() : '';
    if (!title || title.length > ASSISTANT_TITLE_MAX_CHARS) {
      throw new HttpsError('invalid-argument', '@core.assistant/error.title-invalid', { max: String(ASSISTANT_TITLE_MAX_CHARS) });
    }
    await repository.update(tenantId, conversationId, { title, updatedAt: Date.now() });
    return { ok: true };
  },
);
