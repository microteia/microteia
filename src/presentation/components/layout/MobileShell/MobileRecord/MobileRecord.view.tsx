import React from 'react';
import { Badge } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { InfoBanner } from '../../../ui/InfoBanner';
import { RecordReading } from '../../../ui/RecordReading';
import { Spinner } from '../../../ui/Spinner';
import { TagManager } from '../../../ui/TagManager';
import { UserAvatar } from '../../../ui/UserAvatar';
import { DocumentsPanel, NotesPanel } from '../../EntityDetailPanels';
import { getScreenIcon } from '../../../../shared/screenIcons';
import { useT } from '../../../../shared/i18n/useT';
import { MobileActionBar } from '../MobileActionBar';
import { useMobileRecordViewModel } from './MobileRecord.viewmodel';
import { S } from './MobileRecord.styles';

/** A leitura de um registro no celular (#157), com as ações dele embaixo (#158). */
export const MobileRecord: React.FC<{ tabKey: string; active: boolean }> = ({ tabKey, active }) => {
  const t = useT('core.records');
  const vm = useMobileRecordViewModel(tabKey, active);
  const { detail } = vm;
  const { definition } = detail;

  if (vm.status === 'loading') return <S.Centered><Spinner /></S.Centered>;
  if (vm.status !== 'ready' || !definition) {
    return (
      <S.Notice>
        <InfoBanner
          variant="info"
          message={t(vm.status === 'not-found'
            ? 'record.not-found'
            : vm.status === 'forbidden' ? 'screen.no-read-permission' : 'screen.unavailable')}
        />
      </S.Notice>
    );
  }

  const tags = definition.hasTags ? detail.tagAdapter.getAppliedTags(detail.recordId ?? '') : [];

  return (
    <S.Page>
      <S.Header>
        <S.Avatar>
          {detail.recordImageUrl
            ? <UserAvatar src={detail.recordImageUrl} name={vm.title} size={44} fallback={getScreenIcon(definition.icon, 22)} />
            : getScreenIcon(definition.icon, 22)}
        </S.Avatar>
        <S.Identity>
          <S.Title>{vm.title}</S.Title>
          {detail.recordSubtitle && <S.Subtitle>{detail.recordSubtitle}</S.Subtitle>}
          {tags.length > 0 && (
            <S.Pills>
              {tags.map((tag) => <Badge key={tag.id} color={tag.color}>{tag.name}</Badge>)}
            </S.Pills>
          )}
        </S.Identity>
      </S.Header>

      {vm.tabs.length > 1 && (
        <S.Tabs role="tablist">
          {vm.tabs.map((tab) => (
            <S.Tab
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={detail.activeTab === tab.key}
              $active={detail.activeTab === tab.key}
              onClick={() => detail.setActiveTab(tab.key)}
            >
              {tab.label}
            </S.Tab>
          ))}
        </S.Tabs>
      )}

      <S.Content>
        {detail.activeTab === 'data' && (
          <>
            {detail.editWindow && (
              <InfoBanner variant={detail.isEditLocked ? 'warning' : 'info'} message={detail.editWindow.notice} />
            )}
            {detail.recordLock?.isLocked && <InfoBanner variant="warning" message={detail.recordLock.notice} />}
            {detail.otherContainer && (
              <>
                <InfoBanner variant="info" message={detail.otherContainer.message} />
                <Button variant="secondary" size="sm" onClick={detail.otherContainer.onSwitch}>
                  {detail.otherContainer.switchLabel}
                </Button>
              </>
            )}
            {detail.record && (
              <RecordReading
                collection={detail.collection}
                fields={detail.sortedFields}
                values={detail.formValues}
                record={detail.record}
                body={definition.mobile?.detail?.body}
                isHiddenWhen={detail.screenActions.isHiddenWhen}
              />
            )}
          </>
        )}
        {detail.activeTab === 'notes' && definition.hasNotes && (
          <S.Panel>
            <NotesPanel controller={detail.notesController} canDelete={false} canAdd={detail.canAddNotes} />
          </S.Panel>
        )}
        {detail.activeTab === 'documents' && definition.hasDocuments && (
          <S.Panel>
            <DocumentsPanel
              controller={vm.docsController}
              canDelete={false}
              isLocked={detail.isEditLocked}
              canManageTypes={false}
              canAttach={detail.canAttachDocuments}
            />
          </S.Panel>
        )}
        {detail.childTabs.find((tab) => tab.key === detail.activeTab)?.content}
      </S.Content>

      <MobileActionBar actions={detail.screenActions} />
      {detail.isTagManagerOpen && detail.recordId && (
        <TagManager entityId={detail.recordId} onClose={detail.closeTagManager} adapter={detail.tagAdapter} />
      )}
    </S.Page>
  );
};
