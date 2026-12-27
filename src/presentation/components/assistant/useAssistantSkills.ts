import { useCallback, useMemo, useRef, useState } from 'react';
import type { IAssistantRepository } from '../../../domain/repositories/IAssistantRepository';
import type { AssistantSkillCommand } from '../../../domain/schema/assistant/assistantConversation';
import { makeListAssistantSkillsUseCase } from '../../../domain/usecases/assistant/AssistantUseCases';

/** O tempo que o servidor também guarda a lista: pedir antes traria a mesma. */
const FRESH_MS = 60_000;

export interface AssistantSkillsController {
  skills: AssistantSkillCommand[];
  /** Busca a lista, ou devolve a que ainda vale. Rejeita quando o servidor não a entrega. */
  load: () => Promise<AssistantSkillCommand[]>;
}

/**
 * As skills que a pessoa pode chamar com `/` (#174). Buscadas quando ela digita a barra, e não ao abrir o painel:
 * a maioria das conversas não as chama, e cada busca é uma ida à function.
 */
export const useAssistantSkills = (repository: IAssistantRepository, tenantId: string): AssistantSkillsController => {
  const [loaded, setLoaded] = useState<{ tenantId: string; skills: AssistantSkillCommand[] } | null>(null);
  const requestRef = useRef<{ tenantId: string; at: number; result: Promise<AssistantSkillCommand[]> } | null>(null);
  const list = useMemo(() => makeListAssistantSkillsUseCase(repository), [repository]);

  const load = useCallback(async () => {
    if (!tenantId) return [];
    const current = requestRef.current;
    if (current && current.tenantId === tenantId && Date.now() - current.at < FRESH_MS) return current.result;
    const request = { tenantId, at: Date.now(), result: list.execute(tenantId) };
    requestRef.current = request;
    try {
      const skills = await request.result;
      if (requestRef.current === request) setLoaded({ tenantId, skills });
      return skills;
    } catch (failure) {
      // A falha não vale por um minuto: a próxima barra tenta de novo.
      if (requestRef.current === request) requestRef.current = null;
      throw failure;
    }
  }, [list, tenantId]);

  const skills = useMemo(() => (loaded?.tenantId === tenantId ? loaded.skills : []), [loaded, tenantId]);
  return useMemo(() => ({ skills, load }), [skills, load]);
};
