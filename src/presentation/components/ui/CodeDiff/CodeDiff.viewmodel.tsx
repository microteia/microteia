import { useCallback, useEffect, useId, useMemo, useRef } from 'react';
import { useTheme } from 'styled-components';
import type * as Monaco from 'monaco-editor';
import type { DiffOnMount } from '@monaco-editor/react';
import { applyEditorTheme } from '../../../../infrastructure/monaco/editorTheme';
import type { CodeEditorLanguage } from '../../../../infrastructure/monaco/monacoWorkerRoute';

export interface CodeDiffProps {
  before: string;
  after: string;
  language: CodeEditorLanguage;
}

export interface CodeDiffViewModel extends CodeDiffProps {
  beforePath: string;
  afterPath: string;
  handleMount: DiffOnMount;
  options: Monaco.editor.IDiffEditorConstructionOptions;
}

export const useCodeDiffViewModel = ({ before, after, language }: CodeDiffProps): CodeDiffViewModel => {
  const theme = useTheme();
  const instanceId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const editorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);

  const handleMount = useCallback<DiffOnMount>((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    applyEditorTheme(monaco, theme);
  }, [theme]);

  useEffect(() => {
    if (monacoRef.current) applyEditorTheme(monacoRef.current, theme);
  }, [theme]);

  // A biblioteca descarta os textos ANTES do editor que os mostra, e o Monaco lança. Por isso ela os conserva
  // (`keepCurrent…Model`), e eles saem aqui, depois de soltos do editor.
  useEffect(() => () => {
    const model = editorRef.current?.getModel();
    editorRef.current?.setModel(null);
    model?.original.dispose();
    model?.modified.dispose();
  }, []);

  // Sem `hideUnchangedRegions`: a contagem de linhas ocultas é texto do Monaco, só em inglês.
  const options = useMemo<Monaco.editor.IDiffEditorConstructionOptions>(() => ({
    readOnly: true,
    originalEditable: false,
    fontFamily: theme.fonts.mono,
    minimap: { enabled: false },
    renderOverviewRuler: false,
    wordWrap: 'on',
    scrollBeyondLastLine: false,
    automaticLayout: true,
  }), [theme]);

  return {
    before,
    after,
    language,
    beforePath: `file:///microteia-diff-${instanceId}-before`,
    afterPath: `file:///microteia-diff-${instanceId}-after`,
    handleMount,
    options,
  };
};
