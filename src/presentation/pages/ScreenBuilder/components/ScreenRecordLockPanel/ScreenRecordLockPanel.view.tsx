import React from 'react';
import { S } from './ScreenRecordLockPanel.styles';
import { Checkbox } from '../../../../components/ui/Checkbox';
import { InfoBanner } from '../../../../components/ui/InfoBanner';
import { Input, InputGroup, Label } from '../../../../components/ui/Input';
import { MultiSearchSelect } from '../../../../components/ui/MultiSearchSelect';
import type { MultiSearchSelectOption } from '../../../../components/ui/MultiSearchSelect';
import { SearchSelect } from '../../../../components/ui/SearchSelect';
import type { SearchSelectOption } from '../../../../components/ui/SearchSelect';
import { TagInput } from '../../../../components/ui/TagInput';
import { useT } from '../../../../shared/i18n/useT';
import type { RecordLockFormState } from './screenRecordLockForm';

export interface ScreenRecordLockPanelProps {
  form: RecordLockFormState;
  /** Os campos que podem guardar o estado. */
  stateFieldOptions: SearchSelectOption[];
  /** Os estados que o campo escolhido conhece (as opções da lista, sim/não); vazio = digitados. */
  valueOptions: MultiSearchSelectOption[];
  /** Os outros campos da tela — os que continuam editáveis no registro travado. */
  writableFieldOptions: MultiSearchSelectOption[];
  /** As automações do escritório, com as de extensão pelo endereço que a instalação reconhece. */
  workflowOptions: MultiSearchSelectOption[];
  /** O defeito que impede gravar, já traduzido; `null` quando não há. */
  issue: string | null;
  /** A tela veio de uma extensão: a trava que ela declarar vence na próxima atualização. */
  fromExtension: boolean;
  /** A tela é filha: seguir a trava do pai é oferecido. */
  hasParent: boolean;
  /** O pai não trava por estado, e então seguir o pai não trava nada; `null` quando trava. */
  parentNotice: string | null;
  onChange: (patch: Partial<RecordLockFormState>) => void;
}

/** A aba "Trava por estado" da tela: em que estado o registro vira final, e quem o muda. Só desenha o que recebe. */
export const ScreenRecordLockPanel: React.FC<ScreenRecordLockPanelProps> = ({
  form,
  stateFieldOptions,
  valueOptions,
  writableFieldOptions,
  workflowOptions,
  issue,
  fromExtension,
  hasParent,
  parentNotice,
  onChange,
}) => {
  const t = useT('core.records');
  return (
    <S.Panel>
      <InfoBanner variant="info" message={t('record-lock.panel.description')} />
      {fromExtension && <InfoBanner variant="warning" message={t('record-lock.panel.from-extension')} />}
      <Checkbox
        label={t('record-lock.panel.enabled')}
        checked={form.enabled}
        onChange={(enabled) => onChange({ enabled })}
      />
      {form.enabled && (hasParent || form.fromParent) && (
        <>
          <Checkbox
            label={t('record-lock.panel.from-parent')}
            checked={form.fromParent}
            onChange={(fromParent) => onChange({ fromParent })}
          />
          <S.Hint>{t('record-lock.panel.from-parent.hint')}</S.Hint>
        </>
      )}
      {form.enabled && form.fromParent && (
        <>
          {parentNotice && <InfoBanner variant="warning" message={parentNotice} />}
          <InputGroup>
            <Label>{t('record-lock.panel.writable')}</Label>
            <MultiSearchSelect
              options={writableFieldOptions}
              values={form.writableFields}
              onChange={(writableFields) => onChange({ writableFields })}
              placeholder={t('record-lock.panel.writable.placeholder')}
            />
            <S.Hint>{t('record-lock.panel.from-parent.writable.hint')}</S.Hint>
          </InputGroup>
          <InputGroup>
            <Label>{t('record-lock.panel.message')}</Label>
            <Input value={form.message} onChange={(event) => onChange({ message: event.target.value })} />
            <S.Hint>{t('record-lock.panel.message.hint')}</S.Hint>
          </InputGroup>
          {issue && <InfoBanner variant="warning" message={issue} />}
        </>
      )}
      {form.enabled && !form.fromParent && (
        <>
          <InputGroup>
            <Label>{t('record-lock.panel.field')}</Label>
            <SearchSelect
              options={stateFieldOptions}
              value={form.field}
              onChange={(field) => onChange({ field, values: [] })}
              placeholder={t('record-lock.panel.field.placeholder')}
            />
          </InputGroup>
          <InputGroup>
            <Label>{t('record-lock.panel.values')}</Label>
            {valueOptions.length > 0 ? (
              <MultiSearchSelect
                options={valueOptions}
                values={form.values}
                onChange={(values) => onChange({ values })}
                placeholder={t('record-lock.panel.values.placeholder')}
              />
            ) : (
              <TagInput
                value={form.values}
                onChange={(values) => onChange({ values })}
                placeholder={t('record-lock.panel.values.placeholder')}
              />
            )}
            <S.Hint>{t('record-lock.panel.values.hint')}</S.Hint>
          </InputGroup>
          <InputGroup>
            <Label>{t('record-lock.panel.writable')}</Label>
            <MultiSearchSelect
              options={writableFieldOptions}
              values={form.writableFields}
              onChange={(writableFields) => onChange({ writableFields })}
              placeholder={t('record-lock.panel.writable.placeholder')}
            />
            <S.Hint>{t('record-lock.panel.writable.hint')}</S.Hint>
          </InputGroup>
          <Checkbox
            label={t('record-lock.panel.delete')}
            checked={form.locksDelete}
            onChange={(locksDelete) => onChange({ locksDelete })}
          />
          <Checkbox
            label={t('record-lock.panel.clone')}
            checked={form.hidesClone}
            onChange={(hidesClone) => onChange({ hidesClone })}
          />
          <InputGroup>
            <Label>{t('record-lock.panel.unlocked-by')}</Label>
            <MultiSearchSelect
              options={workflowOptions}
              values={form.unlockedBy}
              onChange={(unlockedBy) => onChange({ unlockedBy })}
              placeholder={t('record-lock.panel.workflows.placeholder')}
            />
            <S.Hint>{t('record-lock.panel.unlocked-by.hint')}</S.Hint>
          </InputGroup>
          <Checkbox
            label={t('record-lock.panel.entered-by.enabled')}
            checked={form.restrictsEntry}
            onChange={(restrictsEntry) => onChange({ restrictsEntry })}
          />
          {form.restrictsEntry && (
            <InputGroup>
              <Label>{t('record-lock.panel.entered-by')}</Label>
              <MultiSearchSelect
                options={workflowOptions}
                values={form.enteredBy}
                onChange={(enteredBy) => onChange({ enteredBy })}
                placeholder={t('record-lock.panel.workflows.placeholder')}
              />
              <S.Hint>{t('record-lock.panel.entered-by.hint')}</S.Hint>
            </InputGroup>
          )}
          <InputGroup>
            <Label>{t('record-lock.panel.message')}</Label>
            <Input value={form.message} onChange={(event) => onChange({ message: event.target.value })} />
            <S.Hint>{t('record-lock.panel.message.hint')}</S.Hint>
          </InputGroup>
          <InfoBanner variant="warning" message={t('record-lock.panel.workflows.trust')} />
          {issue && <InfoBanner variant="warning" message={issue} />}
        </>
      )}
    </S.Panel>
  );
};
