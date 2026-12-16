import React from 'react';
import { RiPlayLine, RiCloseLine, RiExternalLinkLine } from 'react-icons/ri';
import { S } from './RunModal.styles';
import { useRunModalViewModel, type RunModalProps, type RunModalLogLevel, type RunModalTone } from './RunModal.viewmodel';
import { Button } from '../Button';
import { InfoBanner } from '../InfoBanner';
import { ParameterField } from '../ParameterField';
import { useT } from '../../../shared/i18n/useT';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';

const levelTone = (level: RunModalLogLevel): RunModalTone => {
  if (level === 'ERROR') return 'danger';
  if (level === 'WARN') return 'warning';
  if (level === 'SUCCESS') return 'success';
  return 'muted';
};

export const RunModal: React.FC<RunModalProps> = (props) => {
  const vm = useRunModalViewModel(props);
  const t = useT('core.ui');
  const phone = useWorkspaceDevice() === 'phone';

  return (
    <S.Overlay $phone={phone} onClick={(e) => e.target === e.currentTarget && vm.handleClose()}>
      <S.Box $phone={phone}>
        <S.Header $phone={phone}>
          <S.Title>
            <RiPlayLine size={18} />
            {props.title}
          </S.Title>
          <S.CloseBtn type="button" onClick={vm.handleClose} title={t('action.close')}>
            <RiCloseLine size={18} />
          </S.CloseBtn>
        </S.Header>

        <S.Body $phone={phone}>
          {vm.phase === 'input' ? (
            <>
              {vm.hasParameters ? (
                <>
                  {vm.showsAuthoringDetail && (
                    <S.ModeTabs>
                      <S.ModeTab $active={vm.mode === 'form'} type="button" onClick={() => vm.setMode('form')}>
                        {t('run.mode.form')}
                      </S.ModeTab>
                      <S.ModeTab $active={vm.mode === 'json'} type="button" onClick={() => vm.setMode('json')}>
                        {t('run.mode.json')}
                      </S.ModeTab>
                    </S.ModeTabs>
                  )}

                  {vm.mode === 'form' ? (
                    vm.parameters.map((param) => (
                      <S.Field key={param.key}>
                        <S.FieldLabel>
                          {param.label || param.key}
                          {param.required && <S.Required>*</S.Required>}
                          {vm.showsAuthoringDetail && <S.FieldKey>{param.key}</S.FieldKey>}
                        </S.FieldLabel>
                        <ParameterField
                          parameter={param}
                          value={vm.getValue(param.key)}
                          onChange={(value) => vm.setValue(param.key, value)}
                        />
                        {vm.fieldError(param.key) && <S.FieldError>{vm.fieldError(param.key)}</S.FieldError>}
                      </S.Field>
                    ))
                  ) : (
                    <S.Field>
                      <S.JsonArea
                        value={vm.jsonText}
                        onChange={(e) => vm.setJsonText(e.target.value)}
                        spellCheck={false}
                      />
                    </S.Field>
                  )}
                </>
              ) : (
                <S.EmptyHint>{t('run.no-parameters', { action: vm.runLabel })}</S.EmptyHint>
              )}

              {vm.formError && <S.JsonError>{vm.formError}</S.JsonError>}
            </>
          ) : (
            <>
              <S.ResultHeader>
                <S.StatusBadge $tone={vm.statusTone}>{vm.statusLabel}</S.StatusBadge>
                {vm.canOpenExecution && (
                  <Button variant="ghost" size="sm" onClick={vm.handleOpenExecution}>
                    <RiExternalLinkLine size={14} />
                    {t('run.open-execution')}
                  </Button>
                )}
              </S.ResultHeader>

              {vm.notice && <InfoBanner message={vm.notice} variant="info" />}

              {vm.result?.error && <S.ErrorBox>{vm.result.error}</S.ErrorBox>}

              <div>
                <S.SectionLabel>{t('run.output')}</S.SectionLabel>
                {vm.outputsJson ? (
                  <S.Pre>{vm.outputsJson}</S.Pre>
                ) : (
                  <S.EmptyLogs>{t('run.output.empty')}</S.EmptyLogs>
                )}
              </div>

              <div>
                <S.SectionLabel>{t('run.logs')}</S.SectionLabel>
                {vm.result && vm.result.logs.length > 0 ? (
                  <S.LogList>
                    {vm.result.logs.map((entry, index) => {
                      const tone = levelTone(entry.level);
                      return (
                        <S.LogLine key={index} $tone={tone}>
                          <S.LogLevel $tone={tone}>{entry.level}</S.LogLevel>
                          <S.LogMessage>{entry.message}</S.LogMessage>
                        </S.LogLine>
                      );
                    })}
                  </S.LogList>
                ) : (
                  <S.EmptyLogs>{t('run.logs.empty')}</S.EmptyLogs>
                )}
              </div>
            </>
          )}
        </S.Body>

        <S.Footer $phone={phone}>
          {vm.phase === 'input' ? (
            <>
              <Button variant="secondary" onClick={vm.handleClose} disabled={vm.running}>
                {t('action.cancel')}
              </Button>
              <Button variant="primary" onClick={() => void vm.handleRun()} disabled={!vm.canRun} $isLoading={vm.running}>
                {vm.runLabel}
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={vm.handleClose}>
                {t('action.close')}
              </Button>
              <Button variant="primary" onClick={vm.handleReset} disabled={!vm.canRunAgain}>
                {t('run.again')}
              </Button>
            </>
          )}
        </S.Footer>
      </S.Box>
    </S.Overlay>
  );
};
