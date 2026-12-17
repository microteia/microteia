import React from 'react';
import { S } from './ScreenMobileDrawingEditor.styles';
import { useScreenMobileDrawingEditorViewModel } from './ScreenMobileDrawingEditor.viewmodel';
import type { ScreenMobileDrawingEditorProps, ScreenMobileDrawingEditorViewModel } from './ScreenMobileDrawingEditor.viewmodel';
import { RecordCardTemplate } from '../../../../components/ui/RecordCardTemplate';
import { RecordReading } from '../../../../components/ui/RecordReading';
import { SearchSelect } from '../../../../components/ui/SearchSelect';
import { TemplateSourceEditor } from '../../../../components/ui/TemplateSourceEditor';
import { useT } from '../../../../shared/i18n/useT';

/** A pré-visualização sobre um registro de verdade, na largura de um telefone. */
const Preview: React.FC<{ vm: ScreenMobileDrawingEditorViewModel; surface: 'card' | 'detail' }> = ({ vm, surface }) => {
  const t = useT('core.records');
  return (
    <S.Preview data-testid={`mobile-${surface}-preview`}>
      <S.Header>
        <S.HeaderTitle>{t('mobile.panel.preview')}</S.HeaderTitle>
        {vm.recordOptions.length > 1 && (
          <S.Picker>
            <SearchSelect
              options={vm.recordOptions}
              value={vm.recordId}
              onChange={vm.setRecordId}
              placeholder={t('card-template.panel.preview.record')}
            />
          </S.Picker>
        )}
      </S.Header>
      {!vm.record && <S.Hint>{t('card-template.panel.preview.empty')}</S.Hint>}
      {vm.record && (
        <S.Phone>
          {surface === 'card' ? (
            <RecordCardTemplate
              body={vm.cardBody}
              record={vm.record}
              resolvers={vm.cardResolvers}
              screenIcon={vm.screenIcon}
              accentColor={vm.cardAccent}
              titleYields
              onOpen={vm.ignoreOpen}
            />
          ) : (
            <>
              <S.RecordTitle>{vm.recordTitle}</S.RecordTitle>
              <RecordReading
                collection={vm.collection}
                fields={vm.recordFields}
                values={vm.recordValues}
                record={vm.record}
                body={vm.detailBody}
                isHiddenWhen={vm.isHiddenWhen}
                inert
              />
            </>
          )}
        </S.Phone>
      )}
    </S.Preview>
  );
};

/** O desenho do cartão ou do registro no celular, no editor Visual/JSON dos outros desenhos. */
export const ScreenMobileDrawingEditor: React.FC<ScreenMobileDrawingEditorProps> = (props) => {
  const vm = useScreenMobileDrawingEditorViewModel(props);
  const t = useT('core.records');
  return (
    <TemplateSourceEditor
      testId={`mobile-${props.surface}-editor`}
      vocabulary={vm.vocabulary}
      source={props.source}
      onSourceChange={props.onSourceChange}
      defaultSource={vm.defaultSource}
      resetLabel={t('portal-template.reset')}
      jsonHint={t(props.surface === 'card' ? 'mobile.panel.card.json-hint' : 'mobile.panel.detail.json-hint')}
      issues={props.issues}
      fields={vm.designFields}
      preview={<Preview vm={vm} surface={props.surface} />}
    />
  );
};
