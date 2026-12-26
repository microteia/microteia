import { useCallback, useId, useMemo, useState } from 'react';
import type { StoredSkillOrigin } from '../../../../domain/repositories/IAgentSkillRepository';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import { declaredSkillName, newSkillFiles, renameSkillFiles } from '../../../../domain/schema/agent/agentSkillStore';
import { isSkillName } from '../../../../domain/schema/plugin/skill';
import type { AgentSkills } from '../../../shared/skills/useAgentSkills';
import { useLabel, useT } from '../../../shared/i18n/useT';

/** O que o diálogo vai gravar: uma skill em branco, a cópia de outra, ou os arquivos de um `.zip`. */
export type SkillDialogRequest =
  | { kind: 'create' }
  | { kind: 'copy' | 'import'; files: Record<string, string>; requiredPermissions?: string[] };

export interface SkillDialogProps {
  request: SkillDialogRequest;
  skills: AgentSkills;
  onClose: () => void;
  onSaved: (origin: StoredSkillOrigin, name: string) => void;
}

export interface SkillDialogViewModel {
  title: string;
  nameInputId: string;
  descriptionInputId: string;
  name: string;
  setName: (name: string) => void;
  description: string;
  setDescription: (description: string) => void;
  asksDescription: boolean;
  origin: string;
  setOrigin: (origin: string) => void;
  originOptions: { value: string; label: string }[];
  /** `null` na substituição: a skill fica ligada ou desligada como está, e a dica diria o contrário. */
  originHint: string | null;
  nameError: string | null;
  /** Já existe uma com este nome, e a importação a substitui. */
  replaces: boolean;
  error: string | null;
  confirmLabel: string;
  canConfirm: boolean;
  confirm: () => void;
}

export const useSkillDialogViewModel = ({ request, skills, onClose, onSaved }: SkillDialogProps): SkillDialogViewModel => {
  const t = useT('core.automation');
  const label = useLabel();
  const nameInputId = useId();
  const descriptionInputId = useId();
  const { origins, find, save } = skills;

  const [name, setName] = useState(() => (request.kind === 'create' ? '' : declaredSkillName(request.files) ?? ''));
  const [description, setDescription] = useState('');
  const [origin, setOrigin] = useState<string>(origins[0] ?? 'personal');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const target: StoredSkillOrigin = origin === 'organization' ? 'organization' : 'personal';
  const existing = find(target, name);
  const replaces = request.kind === 'import' && existing !== undefined;

  const nameError = useMemo(() => {
    if (name === '') return null;
    if (!isSkillName(name)) return t('skills.name.invalid');
    return existing !== undefined && request.kind !== 'import' ? t('skills.name-taken', { name }) : null;
  }, [name, existing, request.kind, t]);

  const originOptions = useMemo(
    () => origins.map((one) => ({
      value: one,
      label: t(one === 'organization' ? 'skills.origin.organization' : 'skills.origin.personal'),
    })),
    [origins, t],
  );

  const confirm = useCallback(() => {
    const files = request.kind === 'create' ? newSkillFiles(name, description) : renameSkillFiles(request.files, name);
    if (files === null) {
      setError(t('skills.rename-impossible'));
      return;
    }
    setSaving(true);
    setError(null);
    save(target, {
      name,
      files,
      // Quem substitui atualiza o texto: a quem ela é oferecida e se está no ar são decisões já tomadas.
      requiredPermissions: replaces
        ? existing?.requiredPermissions
        : request.kind !== 'create' && target === 'organization' ? request.requiredPermissions : undefined,
      active: replaces ? existing?.active === true : false,
    }, { replace: replaces })
      .then(() => {
        onSaved(target, name);
        onClose();
      })
      .catch((cause: unknown) => {
        const reference = cause instanceof Error && cause.message.startsWith('@') ? cause.message : null;
        setError(reference ? label(reference, errorParamsOf(cause)) : t('skills.save-failed'));
        setSaving(false);
      });
  }, [request, name, description, save, target, replaces, existing, onSaved, onClose, label, t]);

  const titles = { create: 'skills.new', copy: 'skills.duplicate', import: 'skills.import' } as const;
  return {
    title: t(titles[request.kind]),
    nameInputId,
    descriptionInputId,
    name,
    setName,
    description,
    setDescription,
    asksDescription: request.kind === 'create',
    origin,
    setOrigin,
    originOptions,
    originHint: replaces ? null : t(target === 'organization' ? 'skills.origin.organization.hint' : 'skills.origin.personal.hint'),
    nameError,
    replaces,
    error,
    confirmLabel: t(replaces ? 'skills.replace' : request.kind === 'import' ? 'skills.import' : 'skills.create'),
    canConfirm: !saving && name !== '' && nameError === null && origins.length > 0
      && (request.kind !== 'create' || description.trim() !== ''),
    confirm,
  };
};
