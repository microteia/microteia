import React from 'react';
import { RiArrowDownSLine, RiArrowRightSLine, RiArrowUpSLine } from 'react-icons/ri';
import { Badge } from '../Badge';
import { InfoBanner } from '../InfoBanner';
import { MarkdownContent } from '../MarkdownContent';
import { getScreenIcon } from '../../../shared/screenIcons';
import { useT } from '../../../shared/i18n/useT';
import type { ReadingContent, ReadingNode } from '../../../shared/entityScreen/resolveRecordReading';
import { useRecordReadingViewModel } from './RecordReading.viewmodel';
import type { ReadingGroup, RecordReadingProps } from './RecordReading.viewmodel';
import { S } from './RecordReading.styles';

const Content: React.FC<{ content: ReadingContent }> = ({ content }) => {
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

const Node: React.FC<{ node: ReadingNode }> = ({ node }) => {
  switch (node.kind) {
    case 'row':
      return (
        <S.Row $gap={node.gap} $align={node.align} $justify={node.justify} $wrap={node.wrap}>
          {node.children.map((child) => <Node key={child.key} node={child} />)}
        </S.Row>
      );
    case 'stack':
      return <S.Stack $gap={node.gap}>{node.children.map((child) => <Node key={child.key} node={child} />)}</S.Stack>;
    case 'section':
      return (
        <S.Group>
          {node.title && <S.SectionTitle>{node.title}</S.SectionTitle>}
          <S.Section $gap={node.gap}>{node.children.map((child) => <Node key={child.key} node={child} />)}</S.Section>
        </S.Group>
      );
    case 'spacer':
      return <S.Spacer />;
    case 'divider':
      return <S.Divider />;
    case 'field':
      return (
        <S.PlacedField $even={node.even}>
          {node.iconKey && <S.FieldIcon>{getScreenIcon(node.iconKey, 16)}</S.FieldIcon>}
          <S.FieldBody>
            {node.label && <S.FieldLabel>{node.label}</S.FieldLabel>}
            <S.FieldValue $variant={node.variant} $size={node.size}>
              {node.content ? <Content content={node.content} /> : '—'}
            </S.FieldValue>
          </S.FieldBody>
        </S.PlacedField>
      );
    case 'text':
      return <S.FixedText $tone={node.tone} $size={node.size}>{node.text}</S.FixedText>;
    case 'icon':
      return <S.Icon $tone={node.tone}>{getScreenIcon(node.iconKey, 16)}</S.Icon>;
    default:
      return null;
  }
};

const Groups: React.FC<{ groups: ReadingGroup[] }> = ({ groups }) => (
  <>
    {groups.map((group) => (
      <S.Group key={group.key}>
        {group.section && <S.SectionTitle>{group.section}</S.SectionTitle>}
        <S.Fields>
          {group.items.map((item) => (
            <S.Field key={item.key}>
              <S.Label>{item.label}</S.Label>
              <S.Value><Content content={item.content} /></S.Value>
            </S.Field>
          ))}
        </S.Fields>
      </S.Group>
    ))}
  </>
);

/** Os dados de um registro para LER: no desenho da tela (`mobile.detail`) ou, sem ele, na ordem do formulário. */
export const RecordReading: React.FC<RecordReadingProps> = (props) => {
  const t = useT('core.records');
  const vm = useRecordReadingViewModel(props);

  if (vm.drawn.length === 0) {
    return (
      <S.Reading>
        {vm.groups.length === 0 && <InfoBanner variant="info" message={t('mobile.record.empty')} />}
        <Groups groups={vm.groups} />
      </S.Reading>
    );
  }

  return (
    <S.Reading>
      {vm.drawn.map((node) => <Node key={node.key} node={node} />)}
      {vm.hasMore && (
        <S.AllFields type="button" aria-expanded={vm.isExpanded} onClick={vm.toggleExpanded}>
          {t('mobile.record.all-fields')}
          {vm.isExpanded ? <RiArrowUpSLine size={20} /> : <RiArrowDownSLine size={20} />}
        </S.AllFields>
      )}
      {vm.hasMore && vm.isExpanded && <Groups groups={vm.groups} />}
    </S.Reading>
  );
};
