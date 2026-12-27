import React from 'react';
import { RiAttachment2, RiCameraLine, RiCloseLine, RiFileTextLine, RiSendPlane2Fill, RiStopFill } from 'react-icons/ri';
import { useAssistantComposerViewModel, type AssistantComposerProps } from './AssistantComposer.viewmodel';
import { useT } from '../../../shared/i18n/useT';
import { S } from './AssistantComposer.styles';

/**
 * O campo da pergunta: Enter envia, Shift+Enter quebra a linha, `/` abre os comandos. Os arquivos da pergunta
 * ficam acima dele até ela ser enviada.
 */
export const AssistantComposer: React.FC<AssistantComposerProps> = (props) => {
  const { attachTextarea, attachFileInput, attachCameraInput, ...vm } = useAssistantComposerViewModel(props);
  const t = useT('core.assistant');

  return (
    <S.Wrapper>
      {vm.suggestions.length > 0 && (
        <S.Suggestions role="listbox">
          {vm.suggestions.map((command) => (
            <S.Suggestion key={command.name} role="option" aria-selected={false} onMouseDown={(event) => { event.preventDefault(); vm.pick(command); }}>
              <S.CommandName>/{command.name}</S.CommandName>
              <S.CommandDescription title={command.description}>{command.description}</S.CommandDescription>
            </S.Suggestion>
          ))}
        </S.Suggestions>
      )}
      {vm.files.length > 0 && (
        <S.Files>
          {vm.files.map((file) => (
            <S.File key={file.uploadId} $failed={file.status === 'failed'}>
              {file.previewUrl ? <S.Preview src={file.previewUrl} alt="" /> : <S.FileIcon><RiFileTextLine size={18} /></S.FileIcon>}
              <S.FileText>
                <S.FileName>{file.name}</S.FileName>
                {file.detail && <S.FileDetail role="status">{file.detail}</S.FileDetail>}
              </S.FileText>
              <S.Tool
                type="button"
                onClick={() => props.files.remove(file.uploadId)}
                title={t('file.remove', { name: file.name })}
                aria-label={t('file.remove', { name: file.name })}
              >
                <RiCloseLine size={16} />
              </S.Tool>
            </S.File>
          ))}
        </S.Files>
      )}
      <S.Box $stacked={vm.phone}>
        <S.HiddenInput ref={attachFileInput} type="file" multiple onChange={vm.filesChosen} />
        {/* O seletor de arquivo do Android nem sempre oferece a câmera; `capture` abre direto nela. */}
        {vm.phone && <S.HiddenInput ref={attachCameraInput} type="file" accept="image/*" capture="environment" onChange={vm.filesChosen} />}
        <S.Tools>
          <S.Tool type="button" onClick={vm.chooseFile} disabled={!vm.canAddFile} title={t('composer.attach')} aria-label={t('composer.attach')}>
            <RiAttachment2 size={18} />
          </S.Tool>
          {vm.phone && (
            <S.Tool type="button" onClick={vm.takePhoto} disabled={!vm.canAddFile} title={t('composer.photo')} aria-label={t('composer.photo')}>
              <RiCameraLine size={18} />
            </S.Tool>
          )}
        </S.Tools>
        <S.Input
          ref={attachTextarea}
          rows={1}
          value={vm.text}
          placeholder={props.placeholder}
          onChange={vm.change}
          onKeyDown={vm.keyDown}
          onPaste={vm.paste}
          aria-label={props.placeholder}
        />
        {props.busy ? (
          <S.Action $stop onClick={props.onStop} disabled={props.stopping} title={props.stopLabel} aria-label={props.stopLabel}>
            <RiStopFill size={16} />
          </S.Action>
        ) : (
          <S.Action $stop={false} onClick={vm.submit} disabled={!vm.canSend} title={props.sendLabel} aria-label={props.sendLabel}>
            <RiSendPlane2Fill size={16} />
          </S.Action>
        )}
      </S.Box>
    </S.Wrapper>
  );
};
