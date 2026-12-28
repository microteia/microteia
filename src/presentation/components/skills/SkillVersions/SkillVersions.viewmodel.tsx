import { useEffect, useMemo, useState } from 'react';
import type { StoredSkillOrigin } from '../../../../domain/repositories/IAgentSkillRepository';
import type { SkillContent, SkillFileChange, SkillVersion } from '../../../../domain/schema/agent/agentSkillStore';
import {
  sameSkillContent,
  skillFileChanges,
  underCurrentName,
} from '../../../../domain/schema/agent/agentSkillStore';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useAuth } from '../../../../stores/useAuth';
import { useNotification } from '../../../../stores/useNotification';
import { useTenant } from '../../../../stores/useTenant';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';

export interface SkillVersionsProps {
  origin: StoredSkillOrigin;
  name: string;
  /** O que está gravado, e não o rascunho da tela. */
  current: SkillContent;
  canRestore: boolean;
  hasUnsavedChanges: boolean;
  /** Grava o conteúdo como o da skill de agora; `false` se não conseguiu, já avisado. */
  onRestore: (content: SkillContent) => Promise<boolean>;
}

export interface SkillVersionsViewModel {
  isOpen: boolean;
  toggleOpen: () => void;
  isLoading: boolean;
  error: string | null;
  versions: { id: string; date: string; author: string | null; isCurrent: boolean }[];
  comparing: {
    id: string;
    date: string;
    files: (SkillFileChange & { label: string })[];
    permissionsChanged: boolean;
    selected: string | null;
    before: string;
    after: string;
  } | null;
  toggleCompare: (id: string) => void;
  selectFile: (path: string) => void;
  restore: (id: string) => void;
}

export const useSkillVersionsViewModel = (
  { origin, name, current, onRestore }: SkillVersionsProps,
): SkillVersionsViewModel => {
  const t = useT('core.automation');
  const label = useLabel();
  const { formatDateTime } = useLocaleFormat();
  const { agentSkillRepository } = useDI();
  const { currentTenant } = useTenant();
  const { user } = useAuth();
  const { notify } = useNotification();
  const tenantId = currentTenant?.id ?? null;
  const userId = user?.id ?? null;

  const [isOpen, setIsOpen] = useState(false);
  const [stored, setStored] = useState<SkillVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comparingId, setComparingId] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  // Só com a seção aberta: cada versão traz o texto inteiro da skill.
  useEffect(() => {
    if (!isOpen || !tenantId || !userId) return undefined;
    return agentSkillRepository.subscribeToVersions(tenantId, origin, userId, name,
      (versions) => { setStored(versions); setError(null); }, (cause) => setError(cause.message));
  }, [agentSkillRepository, isOpen, tenantId, origin, userId, name]);

  const versions = useMemo(() => {
    const currentId = stored?.find((one) => sameSkillContent(one, current))?.id;
    return (stored ?? []).map((one) => ({
      id: one.id,
      date: formatDateTime(one.savedAt),
      author: origin === 'organization' && one.savedByName ? t('skills.versions.by', { name: label(one.savedByName) }) : null,
      isCurrent: one.id === currentId,
    }));
  }, [stored, current, origin, formatDateTime, t, label]);

  const compared = stored?.find((one) => one.id === comparingId);
  const comparing = useMemo<SkillVersionsViewModel['comparing']>(() => {
    if (!compared) return null;
    const files = underCurrentName(compared.files, current.files);
    const { requiredPermissions } = compared;
    const changes = skillFileChanges(files, current.files).map((change) => ({
      ...change,
      label: change.kind === 'added' ? t('skills.versions.file.added', { path: change.path })
        : change.kind === 'removed' ? t('skills.versions.file.removed', { path: change.path })
          : change.path,
    }));
    const selected = (changes.find((one) => one.path === selectedPath) ?? changes[0])?.path ?? null;
    return {
      id: compared.id,
      date: formatDateTime(compared.savedAt),
      files: changes,
      permissionsChanged: !sameSkillContent({ files: {}, requiredPermissions }, { ...current, files: {} }),
      selected,
      before: selected === null ? '' : files[selected] ?? '',
      after: selected === null ? '' : current.files[selected] ?? '',
    };
  }, [compared, current, selectedPath, formatDateTime, t]);

  const restore = async (id: string) => {
    const chosen = stored?.find((one) => one.id === id);
    if (!chosen) return;
    const { requiredPermissions } = chosen;
    if (!(await onRestore({ files: underCurrentName(chosen.files, current.files), requiredPermissions }))) return;
    setComparingId(null);
    notify(t('skills.versions.restored', { date: formatDateTime(chosen.savedAt) }), 'success');
  };

  return {
    isOpen,
    toggleOpen: () => setIsOpen((open) => !open),
    isLoading: stored === null && error === null,
    error,
    versions,
    comparing,
    toggleCompare: (id) => { setComparingId((open) => (open === id ? null : id)); setSelectedPath(null); },
    selectFile: setSelectedPath,
    restore: (id) => { void restore(id); },
  };
};
