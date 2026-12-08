import React from 'react';
import { S } from './ViewDynamicRecord.styles';
import { useViewDynamicRecordViewModel } from './ViewDynamicRecord.viewmodel';
import { Spinner } from '../../components/ui/Spinner';
import { InfoBanner } from '../../components/ui/InfoBanner';
import { Button } from '../../components/ui/Button';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { CustomFieldsSection } from '../../components/ui/CustomFieldsSection';
import { UserAvatar } from '../../components/ui/UserAvatar';
import { TagManager } from '../../components/ui/TagManager';
import { EntityDetailView } from '../../components/layout/EntityDetailView';
import { getScreenIcon } from '../../shared/screenIcons';

import { useLabel, useT } from '../../shared/i18n/useT';
import { useNewRecordTitle } from '../../shared/entityScreen/useNewRecordTitle';
export const ViewDynamicRecordView: React.FC<{ tabKey: string }> = ({ tabKey }) => {
  const t = useT('core.records');
  const label = useLabel();
  const newRecordTitle = useNewRecordTitle();
  const vm = useViewDynamicRecordViewModel(tabKey);
  const definition = vm.definition;

  if (!vm.isAvailable || !definition) {
    return (
      <S.Page>
        <S.Header>
          <S.Title>{t('record.title')}</S.Title>
        </S.Header>
        <S.BannerWrapper>
          {vm.isLoadingDefinition ? (
            <S.SpinnerWrapper><Spinner /></S.SpinnerWrapper>
          ) : (
            <InfoBanner
              variant="info"
              message={t('screen.unavailable')}
            />
          )}
        </S.BannerWrapper>
      </S.Page>
    );
  }

  if (vm.recordNotFound) {
    return (
      <S.Page>
        <S.Header>
          <S.Title>{label(definition.titleSingular)}</S.Title>
        </S.Header>
        <S.BannerWrapper>
          <InfoBanner variant="info" message={t('record.not-found')} />
        </S.BannerWrapper>
      </S.Page>
    );
  }

  const appliedTags = !vm.isNew ? vm.tagAdapter.getAppliedTags(vm.recordId ?? '') : [];

  const dataContent = (
    <S.FormWrapper>
      {vm.editWindow && (
        <InfoBanner variant={vm.isEditLocked ? 'warning' : 'info'} message={vm.editWindow.notice} />
      )}
      {vm.recordLock?.isLocked && <InfoBanner variant="warning" message={vm.recordLock.notice} />}
      {vm.otherContainer && (
        <S.ContainerNotice>
          <InfoBanner variant="info" message={vm.otherContainer.message} />
          <Button variant="secondary" size="sm" onClick={vm.otherContainer.onSwitch}>{vm.otherContainer.switchLabel}</Button>
        </S.ContainerNotice>
      )}
      <CustomFieldsSection
        entity={vm.collection}
        fields={vm.sortedFields}
        values={vm.formValues}
        onChange={vm.setFieldValue}
        onMergeValues={vm.mergeValues}
        errors={vm.fieldErrors}
        fileUpload={vm.fileUpload ?? undefined}
        isNew={vm.isNew}
        isDirty={vm.isDirty}
        disabled={vm.isEditLocked}
      />
    </S.FormWrapper>
  );

  const modals = (
    <>
      {vm.isTagManagerOpen && vm.recordId && (
        <TagManager entityId={vm.recordId} onClose={vm.closeTagManager} adapter={vm.tagAdapter} />
      )}
      <ConfirmModal
        isOpen={vm.recordToDelete !== null}
        title={t('record.delete.title')}
        message={t('record.delete.message', { title: vm.recordToDelete?.title ?? '' })}
        variant="danger"
        confirmLabel={t('core.ui/action.delete')}
        loading={vm.isDeleting}
        onConfirm={() => void vm.confirmDelete()}
        onCancel={vm.cancelDelete}
      />
    </>
  );

  return (
    <EntityDetailView
      isNew={vm.isNew}
      screenActions={vm.screenActions}
      canSave={vm.canSave}
      canDeleteRecordParts={vm.canDeleteRecordParts}
      documentsLocked={vm.isEditLocked}
      canManageDocumentTypes={vm.canManageDocumentTypes}
      canAttachDocuments={vm.canAttachDocuments}
      canAddNotes={vm.canAddNotes}
      avatar={vm.recordImageUrl
        ? <UserAvatar src={vm.recordImageUrl} name={vm.recordTitle} size={48} fallback={getScreenIcon(definition.icon, 22)} />
        : getScreenIcon(definition.icon, 22)}
      title={vm.isNew
        ? newRecordTitle(definition)
        : (vm.recordTitle || label(definition.titleSingular))}
      subtitle={!vm.isNew && vm.recordSubtitle ? vm.recordSubtitle : undefined}
      tags={appliedTags}
      showTags={!vm.isNew && definition.hasTags}
      copyLinkDone={vm.copyLinkDone}
      onCopyLink={vm.handleCopyDeepLink}
      onClone={vm.handleClone}
      showClone={vm.canClone}
      showTagsAction={!vm.isNew && definition.hasTags && vm.canApplyTags}
      onManageTags={vm.openTagManager}
      onSave={() => void vm.handleSave()}
      isSaving={vm.isSaving}
      showDelete={!vm.isNew && vm.canDelete}
      onDelete={vm.requestDelete}
      activeTab={vm.activeTab}
      setActiveTab={vm.setActiveTab}
      showNotesTab={definition.hasNotes}
      showDocsTab={definition.hasDocuments}
      extraTabs={vm.childTabs}
      notesController={vm.notesController}
      docsController={vm.docsController}
      dataContent={dataContent}
      modals={modals}
    />
  );
};
