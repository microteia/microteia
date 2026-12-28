import React, { Suspense, lazy } from 'react';
import { RiArrowRightSLine } from 'react-icons/ri';
import { useT } from '../../../shared/i18n/useT';
import { Button } from '../../ui/Button';
import { InfoBanner } from '../../ui/InfoBanner';
import { Spinner } from '../../ui/Spinner';
import { S } from './SkillVersions.styles';
import type { SkillVersionsProps } from './SkillVersions.viewmodel';
import { useSkillVersionsViewModel } from './SkillVersions.viewmodel';

const CodeDiff = lazy(() => import('../../ui/CodeDiff').then((m) => ({ default: m.CodeDiff })));

/** O histórico de uma skill da organização ou pessoal (#176): comparar com a atual e restaurar. */
export const SkillVersions: React.FC<SkillVersionsProps> = (props) => {
  const t = useT('core.automation');
  const vm = useSkillVersionsViewModel(props);
  const { comparing } = vm;

  return (
    <S.Section>
      <S.Header type="button" onClick={vm.toggleOpen} aria-expanded={vm.isOpen}>
        <S.Chevron $open={vm.isOpen}><RiArrowRightSLine size={18} /></S.Chevron>
        {t('skills.versions')}
      </S.Header>
      {vm.isOpen && (
        <>
          {vm.error && <InfoBanner variant="warning" message={t('versions.load-failed', { detail: vm.error })} />}
          {props.hasUnsavedChanges && <InfoBanner variant="info" message={t('skills.versions.unsaved')} />}
          {vm.isLoading && <Spinner />}
          {!vm.isLoading && !vm.error && vm.versions.length === 0 && <S.Hint>{t('skills.versions.empty')}</S.Hint>}
          {vm.versions.map((version) => (
            <S.Row key={version.id}>
              <div>
                <S.Date>
                  {version.date}
                  {version.isCurrent && <S.Current>{t('versions.current')}</S.Current>}
                </S.Date>
                {version.author && <S.Hint>{version.author}</S.Hint>}
              </div>
              {!version.isCurrent && (
                <S.Actions>
                  <Button type="button" variant="ghost" size="sm" onClick={() => vm.toggleCompare(version.id)}>
                    {t(comparing?.id === version.id ? 'versions.compare.close' : 'versions.compare')}
                  </Button>
                  <Button type="button" variant="secondary" size="sm" disabled={!props.canRestore} onClick={() => vm.restore(version.id)}>
                    {t('versions.restore')}
                  </Button>
                </S.Actions>
              )}
              {comparing?.id === version.id && (
                <S.Comparison>
                  {comparing.permissionsChanged && <S.Hint>{t('skills.versions.permissions-changed')}</S.Hint>}
                  {comparing.files.length === 0 && <S.Hint>{t('skills.versions.no-difference')}</S.Hint>}
                  {comparing.selected !== null && (
                    <>
                      <S.Files>
                        {comparing.files.map((file) => (
                          <S.File key={file.path} type="button" $active={file.path === comparing.selected} onClick={() => vm.selectFile(file.path)}>
                            {file.label}
                          </S.File>
                        ))}
                      </S.Files>
                      <S.Hint>{t('skills.versions.sides', { date: comparing.date })}</S.Hint>
                      <Suspense fallback={<Spinner />}>
                        <CodeDiff language="markdown" before={comparing.before} after={comparing.after} />
                      </Suspense>
                    </>
                  )}
                </S.Comparison>
              )}
            </S.Row>
          ))}
        </>
      )}
    </S.Section>
  );
};
