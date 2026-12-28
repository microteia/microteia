import React from 'react';
import { RiAddLine, RiDeleteBinLine, RiDownloadLine, RiFileCopyLine, RiUploadLine } from 'react-icons/ri';
import { SkillDialog } from '../../components/skills/SkillDialog';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { ExtensionBadge } from '../../components/ui/ExtensionBadge';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { Spinner } from '../../components/ui/Spinner';
import { useT } from '../../shared/i18n/useT';
import { S } from './Skills.styles';
import { useSkillsViewModel } from './Skills.viewmodel';

export const SkillsView: React.FC = () => {
  const t = useT('core.automation');
  const vm = useSkillsViewModel();

  return (
    <S.Page>
      <S.Header>
        <S.Title>{t('page.skills')}</S.Title>
        {vm.canWrite && (
          <S.HeaderActions>
            <S.HiddenInput id={vm.fileInputId} type="file" accept=".zip,.skill,.md" onChange={(event) => void vm.pickFile(event)} />
            <Button as="label" htmlFor={vm.fileInputId} variant="secondary">
              <RiUploadLine size={16} />
              {t('skills.import')}
            </Button>
            <Button type="button" onClick={vm.openNew}>
              <RiAddLine size={16} />
              {t('skills.new')}
            </Button>
          </S.HeaderActions>
        )}
      </S.Header>

      <S.Content>
        <S.Hint>{t('skills.intro')}</S.Hint>
        {vm.agentsOff && <InfoBanner variant="info" message={t('skills.agents-off')} />}
        {vm.failed && <InfoBanner message={t('skills.load-failed')} />}
        {vm.isLoading && <S.EmptyState><Spinner /></S.EmptyState>}
        {!vm.isLoading && !vm.failed && vm.sections.length === 0 && <S.EmptyState>{t('skills.empty')}</S.EmptyState>}
        {vm.sections.map((section) => (
          <S.Section key={section.key}>
            <S.SectionTitle>{section.title}</S.SectionTitle>
            <S.Hint>{section.hint}</S.Hint>
            {section.rows.map(({ key, item, extension, canToggle, canDelete }) => (
              <S.Row key={key}>
                <S.RowInfo type="button" onClick={() => vm.open(item)}>
                  <S.RowName>
                    {item.name}
                    <ExtensionBadge owner={extension} />
                    {item.broken && <S.Broken>{t('skills.broken')}</S.Broken>}
                  </S.RowName>
                  <S.RowDescription>{item.description}</S.RowDescription>
                </S.RowInfo>
                <S.RowActions>
                  <Checkbox
                    label={t('skills.active')}
                    checked={item.active}
                    disabled={!canToggle}
                    onChange={(checked) => vm.toggle(item, checked)}
                  />
                  {vm.canWrite && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => vm.duplicate(item)} title={t('skills.duplicate')}>
                      <RiFileCopyLine size={16} />
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={() => vm.exportSkill(item)} title={t('skills.export')}>
                    <RiDownloadLine size={16} />
                  </Button>
                  {canDelete && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => vm.askDelete(item)} title={t('skills.delete')}>
                      <RiDeleteBinLine size={16} />
                    </Button>
                  )}
                </S.RowActions>
              </S.Row>
            ))}
          </S.Section>
        ))}
      </S.Content>

      {vm.dialog && <SkillDialog request={vm.dialog} skills={vm.skills} onClose={vm.closeDialog} onSaved={vm.openSaved} />}
      <ConfirmModal
        isOpen={vm.deleting !== null}
        title={t('skills.delete')}
        message={t(vm.deleting?.origin === 'organization' ? 'skills.delete.message.organization' : 'skills.delete.message', { name: vm.deleting?.name ?? '' })}
        confirmLabel={t('core.ui/action.delete')}
        variant="danger"
        onConfirm={vm.confirmDelete}
        onCancel={vm.cancelDelete}
      />
    </S.Page>
  );
};
