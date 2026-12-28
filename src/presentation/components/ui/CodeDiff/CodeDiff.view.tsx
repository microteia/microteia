import React from 'react';
import { DiffEditor } from '@monaco-editor/react';
import '../../../../infrastructure/monaco/setupMonaco';
import { Spinner } from '../Spinner';
import { S } from './CodeDiff.styles';
import type { CodeDiffProps } from './CodeDiff.viewmodel';
import { useCodeDiffViewModel } from './CodeDiff.viewmodel';

/** Dois textos lado a lado, só para ler. Em largura pequena o Monaco os mostra um abaixo do outro. */
export const CodeDiff: React.FC<CodeDiffProps> = (props) => {
  const vm = useCodeDiffViewModel(props);
  return (
    <S.Wrapper>
      <DiffEditor
        height="100%"
        language={vm.language}
        original={vm.before}
        modified={vm.after}
        originalModelPath={vm.beforePath}
        modifiedModelPath={vm.afterPath}
        keepCurrentOriginalModel
        keepCurrentModifiedModel
        onMount={vm.handleMount}
        options={vm.options}
        loading={<Spinner />}
      />
    </S.Wrapper>
  );
};
