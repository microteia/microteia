import React from 'react';
import { RiDeleteBinLine } from 'react-icons/ri';
import { S } from './ScreenRollupsPanel.styles';
import { useScreenRollupsPanelViewModel } from './ScreenRollupsPanel.viewmodel';
import type { ScreenRollupsPanelProps } from './ScreenRollupsPanel.viewmodel';
import { Button } from '../../../../components/ui/Button';
import { InfoBanner } from '../../../../components/ui/InfoBanner';
import { Input } from '../../../../components/ui/Input';
import { SearchSelect } from '../../../../components/ui/SearchSelect';
import { MultiSearchSelect } from '../../../../components/ui/MultiSearchSelect';
import { useT } from '../../../../shared/i18n/useT';

/** A aba "Totais": os rollups que o kernel mantém sobre os registros da tela. */
export const ScreenRollupsPanel: React.FC<ScreenRollupsPanelProps> = (props) => {
  const vm = useScreenRollupsPanelViewModel(props);
  const t = useT('core.records');
  return (
    <S.Section>
      <S.SectionTitle>{t('rollup.panel.title')}</S.SectionTitle>
      <S.Hint>{t('rollup.panel.description')}</S.Hint>
      {vm.fromExtension && <InfoBanner variant="warning" message={t('rollup.panel.from-extension')} />}
      {vm.rollups.map((rollup, index) => (
        <S.Card key={`rollup-${index}`}>
          <S.Row>
            <S.Column>
              <S.Caption>{t('rollup.panel.name')}</S.Caption>
              <Input value={rollup.name} onChange={(event) => vm.update(index, { name: event.target.value })} />
            </S.Column>
            <S.Column>
              <S.Caption>{t('rollup.panel.label')}</S.Caption>
              <Input value={rollup.label} onChange={(event) => vm.update(index, { label: event.target.value })} />
            </S.Column>
            <S.RemoveButton type="button" title={t('rollup.panel.remove')} onClick={() => vm.remove(index)}>
              <RiDeleteBinLine />
            </S.RemoveButton>
          </S.Row>

          <S.Caption>{t('rollup.panel.group-by')}</S.Caption>
          <MultiSearchSelect
            options={vm.groupOptions}
            values={rollup.groupBy}
            onChange={(groupBy) => vm.update(index, { groupBy })}
            placeholder={t('rollup.panel.group-by.placeholder')}
          />
          <S.Hint>{t('rollup.panel.group-by.hint')}</S.Hint>

          <S.Caption>{t('rollup.panel.measures')}</S.Caption>
          {rollup.measures.map((measure, position) => (
            <S.MeasureRow key={`measure-${position}`}>
              <Input
                value={measure.key}
                placeholder={t('rollup.panel.measure.key')}
                onChange={(event) => vm.updateMeasure(index, position, { key: event.target.value })}
              />
              <SearchSelect
                options={vm.opOptions}
                value={measure.op}
                onChange={(op) => vm.updateMeasure(index, position, { op: op === 'count' ? 'count' : 'sum' })}
              />
              <SearchSelect
                options={vm.numericOptions}
                value={measure.op === 'sum' ? measure.field : ''}
                onChange={(field) => vm.updateMeasure(index, position, { field })}
                placeholder={t('rollup.panel.measure.field')}
                disabled={measure.op === 'count'}
              />
              <S.RemoveButton type="button" title={t('rollup.panel.remove')} onClick={() => vm.removeMeasure(index, position)}>
                <RiDeleteBinLine />
              </S.RemoveButton>
            </S.MeasureRow>
          ))}
          {vm.canAddMeasure(index) && (
            <S.Actions>
              <Button type="button" variant="secondary" size="sm" onClick={() => vm.addMeasure(index)}>
                {t('rollup.panel.measure.add')}
              </Button>
            </S.Actions>
          )}

          <S.Caption>{t('rollup.panel.where')}</S.Caption>
          {rollup.where.map((condition, position) => (
            <S.ConditionRow key={`condition-${position}`}>
              <SearchSelect
                options={vm.conditionOptions}
                value={condition.field}
                onChange={(field) => vm.updateCondition(index, position, { field })}
                placeholder={t('rollup.panel.where.field')}
              />
              <Input
                value={condition.equals}
                placeholder={t('rollup.panel.where.equals')}
                onChange={(event) => vm.updateCondition(index, position, { equals: event.target.value })}
              />
              <S.RemoveButton type="button" title={t('rollup.panel.remove')} onClick={() => vm.removeCondition(index, position)}>
                <RiDeleteBinLine />
              </S.RemoveButton>
            </S.ConditionRow>
          ))}
          {vm.canAddCondition(index) && (
            <S.Actions>
              <Button type="button" variant="secondary" size="sm" onClick={() => vm.addCondition(index)}>
                {t('rollup.panel.where.add')}
              </Button>
            </S.Actions>
          )}
        </S.Card>
      ))}
      {vm.patched.length > 0 && (
        <S.Card>
          <S.Caption>{t('rollup.panel.patched.title')}</S.Caption>
          <S.Hint>{t('rollup.panel.patched.hint')}</S.Hint>
          {vm.patched.map((rollup) => (
            <S.PatchedRow key={rollup.name}>
              <S.PatchedName>{rollup.title}</S.PatchedName>
              <S.Hint>{rollup.owner}</S.Hint>
            </S.PatchedRow>
          ))}
        </S.Card>
      )}
      {vm.canAdd && (
        <S.Actions>
          <Button type="button" variant="secondary" size="sm" onClick={vm.add}>{t('rollup.panel.add')}</Button>
        </S.Actions>
      )}
      {vm.issues.map((issue) => <InfoBanner key={issue} variant="warning" message={issue} />)}
    </S.Section>
  );
};
