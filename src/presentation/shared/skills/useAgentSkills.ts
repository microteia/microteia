import { useCallback, useEffect, useMemo, useState } from 'react';
import type { StoredSkillOrigin } from '../../../domain/repositories/IAgentSkillRepository';
import {
  PERMISSION_AGENT_SKILLS_MANAGE,
  PERMISSION_AGENT_SKILLS_PERSONAL,
} from '../../../domain/schema/access';
import type { StoredSkill } from '../../../domain/schema/agent/agentSkillStore';
import {
  ORGANIZATION_SKILL_OWNER,
  PERSONAL_SKILL_OWNER,
  extensionSkillKey,
  storedSkillIssues,
} from '../../../domain/schema/agent/agentSkillStore';
import { skillFrontmatter, skillIssues } from '../../../domain/schema/plugin/skill';
import { makeSaveAgentSkillUseCase } from '../../../domain/usecases/skills/AgentSkillUseCases';
import { useDI } from '../../../infrastructure/di/useDI';
import { useAuth } from '../../../stores/useAuth';
import { useAuthorization } from '../../../stores/useAuthorization';
import { useInstalledExtensions } from '../../../stores/useInstalledExtensions';
import { useTenant } from '../../../stores/useTenant';

export interface AgentSkillItem extends StoredSkill {
  /** `organization`, `personal` ou o id da extensão. */
  owner: string;
  origin: StoredSkillOrigin | 'extension';
  description: string;
  /** Não passa na conferência do servidor, que por isso não a entrega a ninguém. */
  broken: boolean;
}

export interface AgentSkills {
  items: AgentSkillItem[];
  isLoading: boolean;
  failed: boolean;
  /** Onde esta pessoa pode gravar. */
  origins: StoredSkillOrigin[];
  find: (owner: string, name: string) => AgentSkillItem | undefined;
  save: (origin: StoredSkillOrigin, skill: StoredSkill, options?: { previousName?: string; replace?: boolean }) => Promise<void>;
  /** Liga ou desliga — a de extensão, para a organização inteira. */
  setActive: (item: AgentSkillItem, active: boolean) => Promise<void>;
  canToggle: (item: AgentSkillItem) => boolean;
  remove: (item: AgentSkillItem) => Promise<void>;
}

const itemOf = (origin: AgentSkillItem['origin'], owner: string, skill: StoredSkill, broken: boolean): AgentSkillItem =>
  ({ ...skill, owner, origin, description: skillFrontmatter(skill)?.description.trim() ?? '', broken });

type Loaded = { key: string; skills: StoredSkill[] };

/**
 * As skills que esta pessoa administra ou vê. Assina enquanto a tela está aberta, e não num store global: o
 * documento traz o texto inteiro, e só duas telas o usam.
 */
export const useAgentSkills = (): AgentSkills => {
  const { agentSkillRepository } = useDI();
  const { currentTenant } = useTenant();
  const { user, effectiveName, effectivePhotoURL } = useAuth();
  const { can, canAll } = useAuthorization();
  const { installed } = useInstalledExtensions();
  const tenantId = currentTenant?.id ?? null;
  const userId = user?.id ?? null;
  const manages = can(PERMISSION_AGENT_SKILLS_MANAGE);
  const writesOwn = can(PERMISSION_AGENT_SKILLS_PERSONAL);

  // Cada resposta leva de quem é: a do escritório anterior nunca aparece no seguinte.
  const key = `${tenantId}/${userId}`;
  const [organization, setOrganization] = useState<Loaded | null>(null);
  const [personal, setPersonal] = useState<Loaded | null>(null);
  const [disabled, setDisabled] = useState<{ key: string; keys: string[] } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId || !userId || !manages) return undefined;
    return agentSkillRepository.subscribe(tenantId, 'organization', userId,
      (skills) => setOrganization({ key, skills }), () => setFailedKey(key));
  }, [agentSkillRepository, tenantId, userId, manages, key]);

  useEffect(() => {
    if (!tenantId || !userId) return undefined;
    return agentSkillRepository.subscribe(tenantId, 'personal', userId,
      (skills) => setPersonal({ key, skills }), () => setFailedKey(key));
  }, [agentSkillRepository, tenantId, userId, key]);

  useEffect(() => {
    if (!tenantId) return undefined;
    return agentSkillRepository.subscribeToDisabled(tenantId, (keys) => setDisabled({ key, keys }));
  }, [agentSkillRepository, tenantId, key]);

  const items = useMemo<AgentSkillItem[]>(() => {
    const off = new Set(disabled?.key === key ? disabled.keys : []);
    const own = (origin: StoredSkillOrigin, owner: string, loaded: Loaded | null) =>
      (loaded?.key === key ? loaded.skills : []).map((skill) => itemOf(origin, owner, skill, storedSkillIssues(skill).length > 0));
    return [
      ...own('personal', PERSONAL_SKILL_OWNER, personal),
      ...(manages ? own('organization', ORGANIZATION_SKILL_OWNER, organization) : []),
      ...installed.filter((extension) => extension.active).flatMap((extension) =>
        (extension.package.skills ?? [])
          .filter((skill) => skillIssues(skill).length === 0)
          // Quem não alcança a skill não a recebe do servidor; só quem as gerencia a vê mesmo assim.
          .filter((skill) => manages || canAll(skill.requiredPermissions ?? []))
          .map((skill) => itemOf('extension', extension.id,
            { ...skill, active: !off.has(extensionSkillKey(extension.id, skill.name)) }, false))),
    ];
  }, [key, organization, personal, disabled, installed, manages, canAll]);

  const saveUseCase = useMemo(() => makeSaveAgentSkillUseCase(agentSkillRepository), [agentSkillRepository]);

  const find = useCallback(
    (owner: string, name: string) => items.find((item) => item.owner === owner && item.name === name),
    [items],
  );

  const save = useCallback<AgentSkills['save']>(async (origin, skill, options) => {
    if (!tenantId || !userId) return;
    await saveUseCase.execute(tenantId, origin, userId, skill, options);
  }, [saveUseCase, tenantId, userId]);

  const setActive = useCallback<AgentSkills['setActive']>(async (item, active) => {
    if (!tenantId || !userId) return;
    if (item.origin === 'extension') {
      await agentSkillRepository.setExtensionSkillEnabled(tenantId, userId, extensionSkillKey(item.owner, item.name), active);
    } else {
      await agentSkillRepository.setActive(tenantId, item.origin, userId, item.name, active);
    }
  }, [agentSkillRepository, tenantId, userId]);

  const remove = useCallback<AgentSkills['remove']>(async (item) => {
    if (!tenantId || !userId || item.origin === 'extension') return;
    await agentSkillRepository.delete(
      tenantId, item.origin, { uid: userId, name: effectiveName ?? '', photoURL: effectivePhotoURL ?? '' }, item.name,
    );
  }, [agentSkillRepository, tenantId, userId, effectiveName, effectivePhotoURL]);

  const canToggle = useCallback(
    (item: AgentSkillItem) => (item.origin === 'personal' ? writesOwn : manages) && (item.active || !item.broken),
    [manages, writesOwn],
  );

  const origins = useMemo<StoredSkillOrigin[]>(
    () => [...(manages ? ['organization' as const] : []), ...(writesOwn ? ['personal' as const] : [])],
    [manages, writesOwn],
  );

  const failed = failedKey === key;
  return {
    items,
    isLoading: !failed && (personal?.key !== key || (manages && organization?.key !== key)),
    failed,
    origins,
    find,
    save,
    setActive,
    canToggle,
    remove,
  };
};
