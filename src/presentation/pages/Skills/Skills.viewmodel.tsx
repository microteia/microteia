import { useCallback, useId, useMemo, useState } from 'react';
import { errorParamsOf } from '../../../domain/errors/LocalizedError';
import type { StoredSkillOrigin } from '../../../domain/repositories/IAgentSkillRepository';
import { AGENT_MCP_FUNCTION } from '../../../domain/schema/agent/agentBackend';
import { ORGANIZATION_SKILL_OWNER, PERSONAL_SKILL_OWNER } from '../../../domain/schema/agent/agentSkillStore';
import { readSkillArchive } from '../../../infrastructure/skills/skillArchive';
import { skillTabKey } from '../../../shared/constants/skillKeys';
import { useNotification } from '../../../stores/useNotification';
import { useWorkspace } from '../../../stores/useWorkspace';
import type { SkillDialogRequest } from '../../components/skills/SkillDialog';
import { useExtensionName } from '../../shared/extensions/useExtensionName';
import { useLabel, useT } from '../../shared/i18n/useT';
import type { AgentSkillItem, AgentSkills } from '../../shared/skills/useAgentSkills';
import { useAgentSkills } from '../../shared/skills/useAgentSkills';
import { useSkillExport } from '../../shared/skills/useSkillExport';
import { useBackendFunctionReady } from '../../shared/useDockPanels';

export interface SkillRow {
  key: string;
  item: AgentSkillItem;
  /** A extensão dona, quando a skill é de uma. */
  extension: string | null;
  canToggle: boolean;
  canDelete: boolean;
}

export interface SkillSection {
  key: string;
  title: string;
  hint: string;
  rows: SkillRow[];
}

export interface SkillsViewModel {
  skills: AgentSkills;
  sections: SkillSection[];
  isLoading: boolean;
  failed: boolean;
  canWrite: boolean;
  /** Nenhum agente recebe skill enquanto a extensão de agentes não está no ar. */
  agentsOff: boolean;
  fileInputId: string;
  dialog: SkillDialogRequest | null;
  deleting: AgentSkillItem | null;
  openNew: () => void;
  closeDialog: () => void;
  open: (item: AgentSkillItem) => void;
  openSaved: (origin: StoredSkillOrigin, name: string) => void;
  duplicate: (item: AgentSkillItem) => void;
  exportSkill: (item: AgentSkillItem) => void;
  toggle: (item: AgentSkillItem, active: boolean) => void;
  askDelete: (item: AgentSkillItem) => void;
  cancelDelete: () => void;
  confirmDelete: () => Promise<void>;
  pickFile: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
}

export const useSkillsViewModel = (): SkillsViewModel => {
  const t = useT('core.automation');
  const label = useLabel();
  const extensionOf = useExtensionName();
  const { openTab } = useWorkspace();
  const { notify } = useNotification();
  const functionReady = useBackendFunctionReady();
  const exportArchive = useSkillExport();
  const skills = useAgentSkills();
  const { items, origins, canToggle, setActive, remove } = skills;
  const fileInputId = useId();

  const [dialog, setDialog] = useState<SkillDialogRequest | null>(null);
  const [deleting, setDeleting] = useState<AgentSkillItem | null>(null);

  const reportFailure = useCallback((cause: unknown, fallback: string) => {
    const reference = cause instanceof Error && cause.message.startsWith('@') ? cause.message : null;
    notify(reference ? label(reference, errorParamsOf(cause)) : t(fallback), 'error');
  }, [label, notify, t]);

  const sections = useMemo<SkillSection[]>(() => {
    const rowsOf = (origin: AgentSkillItem['origin']): SkillRow[] => items
      .filter((item) => item.origin === origin)
      .map((item) => ({
        key: `${item.owner}/${item.name}`,
        item,
        extension: item.origin === 'extension' ? extensionOf(item.owner) : null,
        canToggle: canToggle(item),
        canDelete: item.origin !== 'extension',
      }));
    const all: SkillSection[] = [
      { key: 'personal', title: t('skills.section.personal'), hint: t('skills.section.personal.hint'), rows: rowsOf('personal') },
      { key: 'organization', title: t('skills.section.organization'), hint: t('skills.section.organization.hint'), rows: rowsOf('organization') },
      { key: 'extension', title: t('skills.section.extension'), hint: t('skills.section.extension.hint'), rows: rowsOf('extension') },
    ];
    return all.filter((section) => section.rows.length > 0);
  }, [items, canToggle, extensionOf, t]);

  const open = useCallback((item: AgentSkillItem) => openTab(skillTabKey(item.owner, item.name)), [openTab]);
  const openSaved = useCallback((origin: StoredSkillOrigin, name: string) =>
    openTab(skillTabKey(origin === 'personal' ? PERSONAL_SKILL_OWNER : ORGANIZATION_SKILL_OWNER, name)), [openTab]);

  const toggle = useCallback((item: AgentSkillItem, active: boolean) => {
    setActive(item, active).catch((cause: unknown) => reportFailure(cause, 'skills.save-failed'));
  }, [setActive, reportFailure]);

  const confirmDelete = useCallback(async () => {
    if (!deleting) return;
    try {
      await remove(deleting);
      notify(t('skills.deleted'), 'success');
    } catch (cause) {
      reportFailure(cause, 'skills.delete-failed');
    } finally {
      setDeleting(null);
    }
  }, [deleting, remove, notify, reportFailure, t]);

  const pickFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Zerado em todo caminho: escolher o mesmo arquivo de novo não dispararia o evento.
    event.target.value = '';
    if (!file) return;
    try {
      setDialog({ kind: 'import', files: readSkillArchive(file.name, new Uint8Array(await file.arrayBuffer())) });
    } catch (cause) {
      reportFailure(cause, 'skills.archive.unreadable');
    }
  }, [reportFailure]);

  return {
    skills,
    sections,
    isLoading: skills.isLoading,
    failed: skills.failed,
    canWrite: origins.length > 0,
    agentsOff: !functionReady(AGENT_MCP_FUNCTION),
    fileInputId,
    dialog,
    deleting,
    openNew: useCallback(() => setDialog({ kind: 'create' }), []),
    closeDialog: useCallback(() => setDialog(null), []),
    open,
    openSaved,
    duplicate: useCallback((item: AgentSkillItem) =>
      setDialog({ kind: 'copy', files: item.files, requiredPermissions: item.requiredPermissions }), []),
    exportSkill: useCallback((item: AgentSkillItem) => exportArchive(item.name, item.files), [exportArchive]),
    toggle,
    askDelete: useCallback((item: AgentSkillItem) => setDeleting(item), []),
    cancelDelete: useCallback(() => setDeleting(null), []),
    confirmDelete,
    pickFile,
  };
};
