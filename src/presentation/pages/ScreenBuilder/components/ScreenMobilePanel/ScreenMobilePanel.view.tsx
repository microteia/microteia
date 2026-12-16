import React from 'react';
import { S } from './ScreenMobilePanel.styles';
import { Checkbox } from '../../../../components/ui/Checkbox';
import { InfoBanner } from '../../../../components/ui/InfoBanner';
import { Input, InputGroup, Label } from '../../../../components/ui/Input';
import { useT } from '../../../../shared/i18n/useT';
import type { MobileFormState } from './screenMobileForm';

export interface ScreenMobilePanelProps {
  form: MobileFormState;
  /** A tela veio de uma extensão: a escolha é do escritório, e a posição segue a versão nova que declarar uma. */
  fromExtension: boolean;
  /** Tela filha: no celular ela é uma aba do pai, e só entra no menu por um atalho declarado. */
  ownedChild: boolean;
  onChange: (patch: Partial<MobileFormState>) => void;
}

/** A aba "Celular" da tela: se ela entra no menu do celular, e em que posição. Só desenha o que recebe. */
export const ScreenMobilePanel: React.FC<ScreenMobilePanelProps> = ({ form, fromExtension, ownedChild, onChange }) => {
  const t = useT('core.records');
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
    </S.Panel>
  );
};
