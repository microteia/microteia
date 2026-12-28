import { useEffect, useId, useMemo, useState } from 'react';
import { errorParamsOf } from '../../../domain/errors/LocalizedError';
import type { StoredSkillOrigin } from '../../../domain/repositories/IAgentSkillRepository';
import type { SkillContent } from '../../../domain/schema/agent/agentSkillStore';
import {
  ORGANIZATION_SKILL_OWNER,
  PERSONAL_SKILL_OWNER,
  declaredSkillName,
  storedSkillIssues,
} from '../../../domain/schema/agent/agentSkillStore';
import { SKILL_FILE, isSkillFilePath } from '../../../domain/schema/plugin/skill';
import { storedSkillMessages } from '../../../domain/usecases/plugins/pluginSkills';
import { skillOfTab, skillTabKey } from '../../../shared/constants/skillKeys';
import { useNotification } from '../../../stores/useNotification';
import { useWorkspace } from '../../../stores/useWorkspace';
import type { SkillDialogRequest } from '../../components/skills/SkillDialog';
import { useExtensionName } from '../../shared/extensions/useExtensionName';
import { useLabel, useT } from '../../shared/i18n/useT';
import type { AgentSkills } from '../../shared/skills/useAgentSkills';
import { useAgentSkills } from '../../shared/skills/useAgentSkills';
import { useSkillExport } from '../../shared/skills/useSkillExport';

export interface ViewSkillViewModel {
  skills: AgentSkills;
  state: 'loading' | 'failed' | 'missing' | 'ready';
  name: string;
  /** Por que não se edita: a skill é de uma extensão, ou a pessoa perdeu a permissão. */
  notice: string | null;
  readOnly: boolean;
  active: boolean;
  canToggle: boolean;
  canDuplicate: boolean;
  /** A pessoal só chega ao dono: não há a quem restringi-la. */
  asksPermissions: boolean;
  requiredPermissions: string[];
  setRequiredPermissions: (ids: string[]) => void;
  paths: string[];
  selected: string;
  select: (path: string) => void;
  content: string;
  setContent: (content: string) => void;
  canRemoveSelected: boolean;
  removeSelected: () => void;
  newPath: string;
  newPathInputId: string;
  setNewPath: (path: string) => void;
  newPathError: string | null;
  canAddFile: boolean;
  addFile: () => void;
  issues: string[];
  isDirty: boolean;
  canSave: boolean;
  saving: boolean;
  save: () => void;
  /** De quem são as versões. `null`: a de extensão segue as da extensão, e quem não edita não as lê. */
  versioned: { origin: StoredSkillOrigin; name: string; current: SkillContent } | null;
  restore: (content: SkillContent) => Promise<boolean>;
  toggle: (active: boolean) => void;
  dialog: SkillDialogRequest | null;
  duplicate: () => void;
  closeDialog: () => void;
  openSaved: (origin: StoredSkillOrigin, name: string) => void;
  exportSkill: () => void;
}

export const useViewSkillViewModel = (tabKey: string): ViewSkillViewModel => {
  const t = useT('core.automation');
  const label = useLabel();
  const extensionOf = useExtensionName();
  const { notify } = useNotification();
  const { openTab, closeTab, setTabTitle, activePanelId } = useWorkspace();
  const exportArchive = useSkillExport();
  const skills = useAgentSkills();
  const { find, save: saveSkill, setActive, canToggle, origins, isLoading, failed } = skills;
  const newPathInputId = useId();

  const { owner, name } = useMemo(() => skillOfTab(tabKey), [tabKey]);
  const item = find(owner, name);

  // Só o que a pessoa mudou. Sem rascunho a tela mostra o que está gravado, inclusive o que outra pessoa salvou.
  const [draft, setDraft] = useState<SkillContent | null>(null);
  const [selectedPath, setSelectedPath] = useState(SKILL_FILE);
  const [newPath, setNewPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<SkillDialogRequest | null>(null);

  useEffect(() => { setTabTitle(tabKey, name); }, [tabKey, name, setTabTitle]);

  const origin = item?.origin === 'extension' ? null : item?.origin ?? null;
  const readOnly = origin === null || !origins.includes(origin);
  const stored = useMemo<SkillContent>(
    () => ({ files: item?.files ?? {}, requiredPermissions: item?.requiredPermissions ?? [] }),
    [item],
  );
  const { files, requiredPermissions } = draft ?? stored;

  const paths = useMemo(
    () => Object.keys(files).sort((a, b) => (a === SKILL_FILE ? -1 : b === SKILL_FILE ? 1 : a.localeCompare(b))),
    [files],
  );
  const selected = files[selectedPath] === undefined ? SKILL_FILE : selectedPath;

  // O nome é o que o SKILL.md declara: mudá-lo ali é renomear a skill.
  const nextName = useMemo(() => declaredSkillName(files) ?? name, [files, name]);
  const issues = useMemo(
    () => (item && !readOnly
      ? storedSkillMessages(storedSkillIssues({ name: nextName, files, requiredPermissions }))
        .map((issue) => label(issue.message, issue.messageParams))
      : []),
    [item, readOnly, nextName, files, requiredPermissions, label],
  );

  const edit = (change: Partial<SkillContent>) =>
    setDraft((current) => ({ ...(current ?? stored), ...change }));

  const setContent = (content: string) => {
    if (readOnly || content === files[selected]) return;
    edit({ files: { ...files, [selected]: content } });
  };

  const removeSelected = () => {
    edit({ files: Object.fromEntries(Object.entries(files).filter(([path]) => path !== selected)) });
    setSelectedPath(SKILL_FILE);
  };

  const newPathError = useMemo(() => {
    if (newPath === '') return null;
    if (!isSkillFilePath(newPath)) return t('skills.file.invalid');
    return files[newPath] !== undefined ? t('skills.file.exists') : null;
  }, [newPath, files, t]);
  const canAddFile = newPath !== '' && newPathError === null;

  const addFile = () => {
    if (!canAddFile) return;
    edit({ files: { ...files, [newPath]: '' } });
    setSelectedPath(newPath);
    setNewPath('');
  };

  const reportFailure = (cause: unknown) => {
    const reference = cause instanceof Error && cause.message.startsWith('@') ? cause.message : null;
    notify(reference ? label(reference, errorParamsOf(cause)) : t('skills.save-failed'), 'error');
  };

  const save = () => {
    if (!item || origin === null) return;
    setSaving(true);
    saveSkill(origin, { name: nextName, files, requiredPermissions, active: item.active }, { previousName: name })
      .then(() => {
        notify(t('skills.saved'), 'success');
        setDraft(null);
        if (nextName !== name) {
          closeTab(tabKey, activePanelId ?? 'main');
          openTab(skillTabKey(owner, nextName));
        }
      })
      .catch(reportFailure)
      .finally(() => setSaving(false));
  };

  const restore = async (content: SkillContent): Promise<boolean> => {
    if (!item || origin === null) return false;
    setSaving(true);
    try {
      await saveSkill(origin, { ...content, name, active: item.active }, { previousName: name });
      return true;
    } catch (cause) {
      reportFailure(cause);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const toggle = (active: boolean) => {
    if (item) setActive(item, active).catch(reportFailure);
  };

  const notice = item?.origin === 'extension'
    ? t('skills.read-only.extension', { extension: extensionOf(item.owner) ?? item.owner })
    : item && readOnly ? t('skills.read-only.permission') : null;

  return {
    skills,
    state: item ? 'ready' : failed ? 'failed' : isLoading ? 'loading' : 'missing',
    name,
    notice,
    readOnly,
    active: item?.active === true,
    canToggle: item !== undefined && canToggle(item),
    canDuplicate: origins.length > 0,
    asksPermissions: item !== undefined && item.origin === 'organization',
    requiredPermissions,
    setRequiredPermissions: (ids: string[]) => edit({ requiredPermissions: ids }),
    paths,
    selected,
    select: setSelectedPath,
    content: files[selected] ?? '',
    setContent,
    canRemoveSelected: !readOnly && selected !== SKILL_FILE,
    removeSelected,
    newPath,
    newPathInputId,
    setNewPath,
    newPathError,
    canAddFile,
    addFile,
    issues,
    isDirty: draft !== null,
    canSave: !readOnly && draft !== null && issues.length === 0 && !saving,
    saving,
    save,
    versioned: origin !== null && !readOnly ? { origin, name, current: stored } : null,
    restore,
    toggle,
    dialog,
    duplicate: () => setDialog({ kind: 'copy', files, requiredPermissions }),
    closeDialog: () => setDialog(null),
    openSaved: (target: StoredSkillOrigin, saved: string) =>
      openTab(skillTabKey(target === 'personal' ? PERSONAL_SKILL_OWNER : ORGANIZATION_SKILL_OWNER, saved)),
    exportSkill: () => exportArchive(nextName, files),
  };
};
