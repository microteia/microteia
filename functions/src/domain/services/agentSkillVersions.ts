import type { SkillContent } from '../schema/agent/agentSkillStore';
import { sameSkillContent, skillContentOf } from '../schema/agent/agentSkillStore';

export type StoredSkillKind = 'organization' | 'personal';

/** O documento da skill num instante, com a hora em que o BANCO o gravou — a do cliente não ordena nada. */
export interface SkillSnapshot {
  data: Record<string, unknown>;
  /** Ordenável como texto, e a mesma para a mesma gravação: é o id da versão. */
  revision: string;
}

export interface SkillVersionStore {
  /** O conteúdo da versão mais nova até esta revisão, ela inclusive; `null` se não há. */
  contentUpTo(skillId: string, revision: string): Promise<SkillContent | null>;
  /**
   * Guarda a versão se ela ainda não existe e apaga as que passam do teto. `whileStored`: só enquanto a skill
   * existir — a entrega atrasada não recria o histórico de uma pessoal já excluída.
   */
  save(skillId: string, revision: string, content: SkillContent, savedBy: string, options: { whileStored: boolean }): Promise<void>;
  /** A skill que tomou o lugar desta numa troca de nome feita nesta exclusão; `null` se foi só exclusão. */
  renamedTo(before: Record<string, unknown>, deletedAt: Date): Promise<string | null>;
  /** Leva as versões de uma para a outra, com os mesmos ids. Repetir continua de onde parou. */
  move(fromSkillId: string, toSkillId: string): Promise<void>;
  removeAll(skillId: string): Promise<void>;
}

export interface SkillWrite {
  kind: StoredSkillKind;
  skillId: string;
  before: SkillSnapshot | null;
  after: SkillSnapshot | null;
  time: Date;
}

/**
 * Guarda uma versão a cada mudança de CONTEÚDO de uma skill (#176).
 *
 * Não passa por `versionArtifactOnWrite`, o caminho da automação e do script, porque lá a versão é um NÚMERO,
 * que a execução pausada precisa citar. Aqui ninguém a cita, e a troca de nome — o id da skill é o nome —
 * junta dois históricos em eventos sem ordem garantida. Com a revisão do banco como id, nada depende da
 * ordem: cada entrega grava sempre a mesma versão, no mesmo lugar da lista.
 */
export const versionSkillOnWrite = async (
  { kind, skillId, before, after, time }: SkillWrite,
  store: SkillVersionStore,
): Promise<void> => {
  const personal = kind === 'personal';

  // O texto de antes: o da skill anterior ao versionamento, e o de uma entrega que ainda não chegou.
  const keepBefore = async (target: string, old: SkillSnapshot, whileStored: boolean): Promise<void> => {
    const content = skillContentOf(old.data);
    const known = await store.contentUpTo(target, old.revision);
    if (known && sameSkillContent(known, content)) return;
    await store.save(target, old.revision, content, authorOf(old), { whileStored });
  };

  if (after) {
    const content = skillContentOf(after.data);
    if (before && sameSkillContent(skillContentOf(before.data), content)) return;
    if (before) await keepBefore(skillId, before, personal);
    await store.save(skillId, after.revision, content, authorOf(after), { whileStored: personal });
    return;
  }

  if (!before) return;
  const renamed = await store.renamedTo(before.data, time);
  if (renamed) {
    await store.move(skillId, renamed);
    await keepBefore(renamed, before, personal);
  } else if (personal) {
    await store.removeAll(skillId);
  } else {
    await keepBefore(skillId, before, false);
  }
};

const authorOf = ({ data }: SkillSnapshot): string => (typeof data.updatedBy === 'string' ? data.updatedBy : '');
