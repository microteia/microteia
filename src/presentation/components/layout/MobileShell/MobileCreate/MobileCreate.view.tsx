import React from 'react';
import { Button } from '../../../ui/Button';
import { CustomFieldsSection } from '../../../ui/CustomFieldsSection';
import { InfoBanner } from '../../../ui/InfoBanner';
import { Spinner } from '../../../ui/Spinner';
import { useT } from '../../../../shared/i18n/useT';
import { useMobileCreateViewModel } from './MobileCreate.viewmodel';
import { S } from './MobileCreate.styles';

/** O registro novo no celular (#165), com o salvar embaixo, ao alcance do polegar. */
export const MobileCreate: React.FC<{ tabKey: string }> = ({ tabKey }) => {
  const t = useT('core.ui');
  const vm = useMobileCreateViewModel(tabKey);
  const { detail } = vm;

  if (vm.status === 'loading') return <S.Centered><Spinner /></S.Centered>;
  if (vm.status !== 'ready') {
    return (
      <S.Notice>
        <InfoBanner variant="info" message={t(vm.status === 'blocked' ? 'phone.create.blocked' : 'phone.unavailable')} />
      </S.Notice>
    );
  }

  return (
    <S.Page>
      <S.Content>
        <CustomFieldsSection
          entity={detail.collection}
          fields={vm.fields}
          values={detail.formValues}
          onChange={detail.setFieldValue}
          onMergeValues={detail.mergeValues}
          errors={detail.fieldErrors}
          fileUpload={detail.fileUpload ?? undefined}
          isNew
          isDirty={detail.isDirty}
        />
      </S.Content>
      <S.Bar>
        <Button size="lg" onClick={vm.save} $isLoading={detail.isSaving} disabled={detail.isSaving}>{t(detail.isSaving ? 'saving' : 'action.save')}</Button>
      </S.Bar>
    </S.Page>
  );
};
