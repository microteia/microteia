import React from 'react';
import { RiArrowDownLine, RiArrowUpLine } from 'react-icons/ri';
import { S } from './ScreenMobilePanel.styles';
import { Checkbox } from '../../../../components/ui/Checkbox';
import { Button } from '../../../../components/ui/Button';
import { InfoBanner } from '../../../../components/ui/InfoBanner';
import { Input, InputGroup, Label } from '../../../../components/ui/Input';
import { useT } from '../../../../shared/i18n/useT';
import type { CardTemplateIssue } from '../../../../../domain/schema/ui/cardTemplateIssues';
import { ScreenMobileDrawingEditor } from '../ScreenMobileDrawingEditor';
import type { MobileDrawingField } from '../ScreenMobileDrawingEditor';
import { defaultMobileCardSource, defaultMobileDetailSource, moveMobileAction, toggleMobileAction } from './screenMobileForm';
import type { MobileFormState } from './screenMobileForm';

export interface MobileActionOption {
  key: string;
  label: string;
}

export interface ScreenMobilePanelProps {
  form: MobileFormState;
  /** A tela veio de uma extensão: a escolha é do escritório, e a posição segue a versão nova que declarar uma. */
  fromExtension: boolean;
  /** Tela filha: no celular ela é uma aba do pai, e só entra no menu por um atalho declarado. */
  ownedChild: boolean;
  /** As ações que o registro desta tela pode oferecer no celular: primeiro as escolhidas, na ordem delas. */
  actionOptions: MobileActionOption[];
  /** `null` = a tela ainda não existe: sem campos, não há o que desenhar. */
  screenKey: string | null;
  fields: readonly MobileDrawingField[];
  cardIssues: readonly CardTemplateIssue[];
  detailIssues: readonly CardTemplateIssue[];
  /** Os campos que "Novo" no celular pode pedir: primeiro os escolhidos, na ordem deles. */
  createOptions: MobileActionOption[];
  createIssues: readonly string[];
  onChange: (patch: Partial<MobileFormState>) => void;
}

interface OrderedChoicesProps {
  options: readonly MobileActionOption[];
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
}

/** Marcar e ordenar: as ações do registro e os campos de "Novo" se escolhem do mesmo jeito. */
const OrderedChoices: React.FC<OrderedChoicesProps> = ({ options, chosen, onChange }) => {
  const t = useT('core.records');
  return options.map((option) => {
    const position = chosen.indexOf(option.key);
    return (
      <S.ActionRow key={option.key}>
        <Checkbox
          label={option.label}
          checked={position >= 0}
          onChange={() => onChange(toggleMobileAction(chosen, option.key))}
        />
        {position >= 0 && (
          <S.Moves>
            <Button
              variant="ghost"
              size="sm"
              disabled={position === 0}
              title={t('mobile.panel.actions.up')}
              onClick={() => onChange(moveMobileAction(chosen, option.key, -1))}
            >
              <RiArrowUpLine size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={position === chosen.length - 1}
              title={t('mobile.panel.actions.down')}
              onClick={() => onChange(moveMobileAction(chosen, option.key, 1))}
            >
              <RiArrowDownLine size={14} />
            </Button>
          </S.Moves>
        )}
      </S.ActionRow>
    );
  });
};

/** A aba "Celular" da tela: se ela entra no menu do celular, com que ações e com que desenho. Só desenha o que recebe. */
export const ScreenMobilePanel: React.FC<ScreenMobilePanelProps> = ({
  form, fromExtension, ownedChild, actionOptions, screenKey, fields, cardIssues, detailIssues, createOptions, createIssues, onChange,
}) => {
  const t = useT('core.records');
  // A chave cuja ação saiu do registro não conta: ela não tem linha, e as setas pulariam um lugar vazio.
  const chosen = (form.actions ?? []).filter((key) => actionOptions.some((option) => option.key === key));
  const chosenFields = (form.createFields ?? []).filter((key) => createOptions.some((option) => option.key === key));
  return (
    <S.Panel>
      <InfoBanner variant="info" message={t('mobile.panel.hint')} />
      {ownedChild && <InfoBanner variant="info" message={t('mobile.panel.child')} />}
      {fromExtension && <InfoBanner variant="info" message={t('mobile.panel.from-extension')} />}
      <Checkbox
        label={t('mobile.panel.enabled')}
        checked={form.enabled}
        onChange={(enabled) => onChange({ enabled })}
      />
      {form.enabled && (
        <InputGroup>
          <Label>{t('mobile.panel.order')}</Label>
          <Input type="number" step={1} value={form.order} onChange={(event) => onChange({ order: event.target.value })} />
          <S.Hint>{t('mobile.panel.order.hint')}</S.Hint>
        </InputGroup>
      )}
      <S.Section>
        <Label>{t('mobile.panel.actions')}</Label>
        {actionOptions.length === 0 ? <S.Hint>{t('mobile.panel.actions.empty')}</S.Hint> : (
          <>
            <Checkbox
              label={t('mobile.panel.actions.all')}
              checked={form.actions === null}
              onChange={(all) => onChange({ actions: all ? null : actionOptions.map((option) => option.key) })}
            />
            {form.actions !== null && (
              <OrderedChoices options={actionOptions} chosen={chosen} onChange={(actions) => onChange({ actions })} />
            )}
            <S.Hint>{t('mobile.panel.actions.hint')}</S.Hint>
          </>
        )}
      </S.Section>
      <S.Section>
        <Checkbox label={t('mobile.panel.create')} checked={form.create} onChange={(create) => onChange({ create })} />
        <S.Hint>{t('mobile.panel.create.hint')}</S.Hint>
        {form.create && createOptions.length > 0 && (
          <>
            <Checkbox
              label={t('mobile.panel.create.all')}
              checked={form.createFields === null}
              onChange={(all) => onChange({ createFields: all ? null : createOptions.map((option) => option.key) })}
            />
            {form.createFields !== null && (
              <OrderedChoices options={createOptions} chosen={chosenFields} onChange={(createFields) => onChange({ createFields })} />
            )}
            <S.Hint>{t('mobile.panel.create.fields.hint')}</S.Hint>
          </>
        )}
        {form.create && createIssues.map((issue) => <InfoBanner key={issue} variant="warning" message={issue} />)}
      </S.Section>
      {screenKey && (
        <>
          <S.Section>
            <Checkbox
              label={t('mobile.panel.card.custom')}
              checked={form.cardCustom}
              onChange={(cardCustom) => onChange({ cardCustom, cardSource: form.cardSource || defaultMobileCardSource() })}
            />
            <S.Hint>{t('mobile.panel.card.hint')}</S.Hint>
            {form.cardCustom && (
              <ScreenMobileDrawingEditor
                surface="card"
                screenKey={screenKey}
                source={form.cardSource}
                fields={fields}
                issues={cardIssues}
                onSourceChange={(cardSource) => onChange({ cardSource })}
              />
            )}
          </S.Section>
          <S.Section>
            <Checkbox
              label={t('mobile.panel.detail.custom')}
              checked={form.detailCustom}
              onChange={(detailCustom) => onChange({ detailCustom, detailSource: form.detailSource || defaultMobileDetailSource(fields) })}
            />
            <S.Hint>{t('mobile.panel.detail.hint')}</S.Hint>
            {form.detailCustom && (
              <ScreenMobileDrawingEditor
                surface="detail"
                screenKey={screenKey}
                source={form.detailSource}
                fields={fields}
                issues={detailIssues}
                onSourceChange={(detailSource) => onChange({ detailSource })}
              />
            )}
          </S.Section>
        </>
      )}
    </S.Panel>
  );
};
