import React from 'react';
import { S } from './ScreenMemberVisibilityPanel.styles';
import { Checkbox } from '../../../../components/ui/Checkbox';
import { InfoBanner } from '../../../../components/ui/InfoBanner';
import { InputGroup, Label } from '../../../../components/ui/Input';
import { MultiSearchSelect } from '../../../../components/ui/MultiSearchSelect';
import type { MultiSearchSelectOption } from '../../../../components/ui/MultiSearchSelect';
import { SearchSelect } from '../../../../components/ui/SearchSelect';
import type { SearchSelectOption } from '../../../../components/ui/SearchSelect';
import { useT } from '../../../../shared/i18n/useT';
import type { MemberVisibilityFormState } from './screenMemberVisibilityForm';

export interface ScreenMemberVisibilityPanelProps {
  form: MemberVisibilityFormState;
  /** Os campos da tela que referenciam um membro — os únicos que nomeiam alguém. */
  fieldOptions: MultiSearchSelectOption[];
  /** A supervisão: a derivada primeiro, depois as permissões do catálogo. */
  bypassOptions: SearchSelectOption[];
  /** De onde a tela pode herdar: o pai e os campos de referência simples a outra tela. */
  sourceOptions: SearchSelectOption[];
  /** O defeito que impede gravar, já traduzido; `null` quando não há. */
  issue: string | null;
  /** Quantos campos a regra lê — `MEMBER_VISIBILITY_MAX_FIELDS`. */
  maxFields: number;
  /** A tela veio de uma extensão: a declaração dela vence na próxima atualização. */
  fromExtension: boolean;
  /** Outra tela já é o container de trabalho do escritório — o rótulo dela, para o aviso. */
  containerTakenBy: string | null;
  onChange: (patch: Partial<MemberVisibilityFormState>) => void;
}

/** A aba "Visibilidade dos registros": quem lê cada registro. Só desenha o que recebe. */
export const ScreenMemberVisibilityPanel: React.FC<ScreenMemberVisibilityPanelProps> = ({
  form,
  fieldOptions,
  bypassOptions,
  sourceOptions,
  issue,
  maxFields,
  fromExtension,
  containerTakenBy,
  onChange,
}) => {
  const t = useT('core.records');
  return (
    <S.Panel>
      <InfoBanner variant="info" message={t('member-visibility.panel.description')} />
      {fromExtension && <InfoBanner variant="warning" message={t('member-visibility.panel.from-extension')} />}
      {fieldOptions.length === 0 && sourceOptions.length === 0 && !form.enabled && (
        <InfoBanner variant="warning" message={t('member-visibility.panel.no-member-fields')} />
      )}
      <Checkbox
        label={t('member-visibility.panel.enabled')}
        checked={form.enabled}
        disabled={fieldOptions.length === 0 && sourceOptions.length === 0 && !form.enabled}
        onChange={(enabled) => onChange({ enabled })}
      />
      {form.enabled && (
        <InputGroup>
          <Label>{t('member-visibility.panel.mode')}</Label>
          <SearchSelect
            options={[
              { value: 'named', label: t('member-visibility.panel.mode.named') },
              { value: 'inherit', label: t('member-visibility.panel.mode.inherit') },
            ]}
            value={form.mode}
            onChange={(mode) => onChange({ mode: mode === 'inherit' ? 'inherit' : 'named' })}
          />
        </InputGroup>
      )}
      {form.enabled && form.mode === 'inherit' && (
        <>
          <InputGroup>
            <Label>{t('member-visibility.panel.source')}</Label>
            <SearchSelect
              options={sourceOptions}
              value={form.inheritSource}
              onChange={(inheritSource) => onChange({ inheritSource })}
              placeholder={t('member-visibility.panel.source.placeholder')}
            />
            <S.Hint>{t('member-visibility.panel.source.hint')}</S.Hint>
          </InputGroup>
          {issue && <InfoBanner variant="warning" message={issue} />}
        </>
      )}
      {form.enabled && form.mode === 'named' && (
        <>
          <InputGroup>
            <Label>{t('member-visibility.panel.fields')}</Label>
            <MultiSearchSelect
              options={fieldOptions}
              values={form.userFields}
              onChange={(userFields) => onChange({ userFields })}
              placeholder={t('member-visibility.panel.fields.placeholder')}
            />
            <S.Hint>{t('member-visibility.panel.fields.hint', { max: String(maxFields) })}</S.Hint>
          </InputGroup>
          <Checkbox
            label={t('member-visibility.panel.container')}
            checked={form.container}
            disabled={!!containerTakenBy && !form.container}
            onChange={(container) => onChange({ container })}
          />
          <S.Hint>
            {containerTakenBy && !form.container
              ? t('member-visibility.panel.container.taken', { screen: containerTakenBy })
              : t('member-visibility.panel.container.hint')}
          </S.Hint>
          <InputGroup>
            <Label>{t('member-visibility.panel.bypass')}</Label>
            <SearchSelect
              options={bypassOptions}
              value={form.bypassPermission}
              onChange={(bypassPermission) => onChange({ bypassPermission })}
            />
            <S.Hint>{t('member-visibility.panel.bypass.hint')}</S.Hint>
          </InputGroup>
          {issue && <InfoBanner variant="warning" message={issue} />}
        </>
      )}
    </S.Panel>
  );
};
