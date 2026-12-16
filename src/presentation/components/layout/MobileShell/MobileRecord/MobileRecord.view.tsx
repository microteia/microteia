import React from 'react';
import { RiArrowRightSLine } from 'react-icons/ri';
import { Badge } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { InfoBanner } from '../../../ui/InfoBanner';
import { MarkdownContent } from '../../../ui/MarkdownContent';
import { Spinner } from '../../../ui/Spinner';
import { TagManager } from '../../../ui/TagManager';
import { UserAvatar } from '../../../ui/UserAvatar';
import { DocumentsPanel, NotesPanel } from '../../EntityDetailPanels';
import { getScreenIcon } from '../../../../shared/screenIcons';
import { useT } from '../../../../shared/i18n/useT';
import { MobileActionBar } from '../MobileActionBar';
import { useMobileRecordViewModel } from './MobileRecord.viewmodel';
import type { MobileFieldContent } from './MobileRecord.viewmodel';
import { S } from './MobileRecord.styles';

const FieldContent: React.FC<{ content: MobileFieldContent }> = ({ content }) => {
  switch (content.kind) {
    case 'markdown':
      return <MarkdownContent>{content.text}</MarkdownContent>;
    case 'badges':
      return (
        <S.Pills>
          {content.badges.map((badge, index) => <Badge key={index} color={badge.color}>{badge.label}</Badge>)}
        </S.Pills>
      );
    case 'link':
      return content.external
        ? <S.Link href={content.href} target="_blank" rel="noopener noreferrer">{content.text}</S.Link>
        : <S.Link href={content.href}>{content.text}</S.Link>;
    case 'references':
      return (
        <S.References>
          {content.references.map((reference) => (reference.onOpen ? (
            <S.ReferenceButton key={reference.id} type="button" onClick={reference.onOpen}>
              <span>{reference.title}</span>
              <RiArrowRightSLine size={18} />
            </S.ReferenceButton>
          ) : <S.Text key={reference.id}>{reference.title}</S.Text>))}
        </S.References>
      );
    default:
      return <S.Text>{content.text}</S.Text>;
  }
};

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
            {vm.groups.length === 0 && <InfoBanner variant="info" message={t('mobile.record.empty')} />}
            {vm.groups.map((group) => (
              <S.Group key={group.key}>
                {group.section && <S.SectionTitle>{group.section}</S.SectionTitle>}
                <S.Fields>
                  {group.items.map((item) => (
                    <S.Field key={item.key}>
                      <S.Label>{item.label}</S.Label>
                      <S.Value><FieldContent content={item.content} /></S.Value>
                    </S.Field>
                  ))}
                </S.Fields>
              </S.Group>
            ))}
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
