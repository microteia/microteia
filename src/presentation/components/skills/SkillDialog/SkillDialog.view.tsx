import React from 'react';
import { useT } from '../../../shared/i18n/useT';
import { Button } from '../../ui/Button';
import { InfoBanner } from '../../ui/InfoBanner';
import { ErrorMessage, Input, InputGroup, Label, Textarea } from '../../ui/Input';
import { Modal } from '../../ui/Modal';
import { RadioGroup } from '../../ui/RadioButton';
import { S } from './SkillDialog.styles';
import type { SkillDialogProps } from './SkillDialog.viewmodel';
import { useSkillDialogViewModel } from './SkillDialog.viewmodel';

export const SkillDialog: React.FC<SkillDialogProps> = (props) => {
  const t = useT('core.automation');
  const vm = useSkillDialogViewModel(props);

  return (
    <Modal title={vm.title} onClose={props.onClose}>
      <S.Body>
        <InputGroup>
          <Label htmlFor={vm.nameInputId}>{t('core.ui/field.name')}</Label>
          <Input
            id={vm.nameInputId}
            value={vm.name}
            onChange={(event) => vm.setName(event.target.value)}
            placeholder={t('skills.name.placeholder')}
            $hasError={vm.nameError !== null}
          />
          {vm.nameError ? <ErrorMessage>{vm.nameError}</ErrorMessage> : <S.Hint>{t('skills.name.hint')}</S.Hint>}
        </InputGroup>
        {vm.asksDescription && (
          <InputGroup>
            <Label htmlFor={vm.descriptionInputId}>{t('skills.description')}</Label>
            <Textarea
              id={vm.descriptionInputId}
              value={vm.description}
              onChange={(event) => vm.setDescription(event.target.value)}
              placeholder={t('skills.description.placeholder')}
            />
            <S.Hint>{t('skills.description.hint')}</S.Hint>
          </InputGroup>
        )}
        <InputGroup>
          <Label as="span">{t('skills.origin')}</Label>
          {vm.originOptions.length > 1 && (
            <RadioGroup name={vm.nameInputId} value={vm.origin} onChange={vm.setOrigin} options={vm.originOptions} />
          )}
          {vm.originHint && <S.Hint>{vm.originHint}</S.Hint>}
        </InputGroup>
        {vm.replaces && <InfoBanner message={t('skills.replace.warning', { name: vm.name })} />}
        {vm.error && <ErrorMessage>{vm.error}</ErrorMessage>}
        <S.Actions>
          <Button type="button" variant="secondary" onClick={props.onClose}>{t('core.ui/action.cancel')}</Button>
          <Button type="button" onClick={vm.confirm} disabled={!vm.canConfirm}>{vm.confirmLabel}</Button>
        </S.Actions>
      </S.Body>
    </Modal>
  );
};
