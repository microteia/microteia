import type { DeletionActor } from '../entities';
import type { StoredSkill } from '../schema/agent/agentSkillStore';

/** De quem é a skill que se grava aqui. A de extensão não se grava: segue a versão instalada. */
export type StoredSkillOrigin = 'organization' | 'personal';

export interface IAgentSkillRepository {
  subscribe(
    tenantId: string,
    origin: StoredSkillOrigin,
    userId: string,
    onUpdate: (skills: StoredSkill[]) => void,
    onError: (error: Error) => void,
  ): () => void;
  /**
   * Grava a skill sob o nome dela. `previousName` diferente é uma troca de nome: a antiga sai no mesmo gesto.
   * Sem `replace`, um nome já usado por outra é recusa — a conferência é no banco, não na lista da tela.
   */
  save(
    tenantId: string,
    origin: StoredSkillOrigin,
    userId: string,
    skill: StoredSkill,
    options?: { previousName?: string; replace?: boolean },
  ): Promise<void>;
  setActive(tenantId: string, origin: StoredSkillOrigin, userId: string, name: string, active: boolean): Promise<void>;
  delete(tenantId: string, origin: StoredSkillOrigin, actor: DeletionActor, name: string): Promise<void>;
  /** As skills de extensão desligadas, como `<extensão>/<nome>`. */
  subscribeToDisabled(tenantId: string, onUpdate: (keys: string[]) => void): () => void;
  setExtensionSkillEnabled(tenantId: string, userId: string, key: string, enabled: boolean): Promise<void>;
}
