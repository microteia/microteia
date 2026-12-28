import React, { Suspense, lazy } from 'react';
import { RiAddLine, RiDeleteBinLine, RiDownloadLine, RiFileCopyLine, RiSave3Line } from 'react-icons/ri';
import { SkillDialog } from '../../components/skills/SkillDialog';
import { SkillVersions } from '../../components/skills/SkillVersions';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { ErrorMessage, Input, Label } from '../../components/ui/Input';
import { PermissionPicker } from '../../components/ui/PermissionPicker';
import { Spinner } from '../../components/ui/Spinner';
import { useT } from '../../shared/i18n/useT';
import { S } from './ViewSkill.styles';
import { useViewSkillViewModel } from './ViewSkill.viewmodel';

const CodeEditor = lazy(() =>
  import('../../components/ui/CodeEditor').then((m) => ({ default: m.CodeEditor })),
);

export const ViewSkillView: React.FC<{ tabKey: string }> = ({ tabKey }) => {
  const t = useT('core.automation');
  const vm = useViewSkillViewModel(tabKey);

  if (vm.state === 'loading') return <S.EmptyState><Spinner /></S.EmptyState>;
  if (vm.state !== 'ready') {
    return <S.EmptyState>{t(vm.state === 'failed' ? 'skills.load-failed' : 'skills.not-found')}</S.EmptyState>;
  }

  return (
    <S.Page>
      <S.Header>
        <S.Title>{vm.name}</S.Title>
        <S.HeaderActions>
          <Checkbox label={t('skills.active')} checked={vm.active} disabled={!vm.canToggle} onChange={vm.toggle} />
          {vm.canDuplicate && (
            <Button type="button" variant="ghost" size="sm" onClick={vm.duplicate} title={t('skills.duplicate')}>
              <RiFileCopyLine size={16} />
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={vm.exportSkill} title={t('skills.export')}>
            <RiDownloadLine size={16} />
          </Button>
          {!vm.readOnly && (
            <Button type="button" size="sm" onClick={vm.save} disabled={!vm.canSave}>
              <RiSave3Line size={16} />
              {t('core.ui/action.save')}
            </Button>
          )}
        </S.HeaderActions>
      </S.Header>

      <S.Content>
        {vm.notice && <InfoBanner variant="info" message={vm.notice} />}
        {!vm.readOnly && !vm.active && <InfoBanner variant="info" message={t('skills.inactive.notice')} />}
        {vm.issues.length > 0 && <S.Issues>{vm.issues.map((issue) => <li key={issue}>{issue}</li>)}</S.Issues>}

        <S.Workbench>
          <S.Files>
            {vm.paths.map((path) => (
              <S.File key={path} type="button" $active={path === vm.selected} onClick={() => vm.select(path)}>{path}</S.File>
            ))}
            {vm.canRemoveSelected && (
              <Button type="button" variant="ghost" size="sm" onClick={vm.removeSelected}>
                <RiDeleteBinLine size={14} />
                {t('skills.file.remove')}
              </Button>
            )}
            {!vm.readOnly && (
              <S.NewFile>
                <Label htmlFor={vm.newPathInputId}>{t('skills.file.new')}</Label>
                <S.NewFileRow>
                  <Input
                    id={vm.newPathInputId}
                    value={vm.newPath}
                    onChange={(event) => vm.setNewPath(event.target.value)}
                    placeholder={t('skills.file.placeholder')}
                    $hasError={vm.newPathError !== null}
                  />
                  <Button type="button" variant="secondary" size="sm" onClick={vm.addFile} disabled={!vm.canAddFile} title={t('core.ui/action.add')}>
                    <RiAddLine size={14} />
                  </Button>
                </S.NewFileRow>
                {vm.newPathError && <ErrorMessage>{vm.newPathError}</ErrorMessage>}
              </S.NewFile>
            )}
          </S.Files>
          <S.Editor>
            <Suspense fallback={<Spinner />}>
              <CodeEditor
                key={vm.selected}
                language="markdown"
                value={vm.content}
                onChange={vm.setContent}
                readOnly={vm.readOnly}
              />
            </Suspense>
          </S.Editor>
        </S.Workbench>

        {vm.asksPermissions && (
          <S.Section>
            <S.SectionTitle>{t('skills.permissions')}</S.SectionTitle>
            <S.Hint>{t('skills.permissions.hint')}</S.Hint>
            <PermissionPicker selected={vm.requiredPermissions} onChange={vm.setRequiredPermissions} />
          </S.Section>
        )}

        {vm.versioned && (
          <SkillVersions
            key={`${vm.versioned.origin}/${vm.versioned.name}`}
            origin={vm.versioned.origin}
            name={vm.versioned.name}
            current={vm.versioned.current}
            canRestore={!vm.isDirty && !vm.saving}
            hasUnsavedChanges={vm.isDirty}
            onRestore={vm.restore}
          />
        )}
      </S.Content>

      {vm.dialog && <SkillDialog request={vm.dialog} skills={vm.skills} onClose={vm.closeDialog} onSaved={vm.openSaved} />}
    </S.Page>
  );
};
