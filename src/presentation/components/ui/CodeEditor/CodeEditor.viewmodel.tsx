import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTheme } from 'styled-components';
import type * as Monaco from 'monaco-editor';
import type { OnChange, OnMount } from '@monaco-editor/react';
import { applyEditorTheme } from '../../../../infrastructure/monaco/editorTheme';
import type { CodeEditorLanguage } from '../../../../infrastructure/monaco/monacoWorkerRoute';
import { LANGUAGES_WITHOUT_SERVICE } from '../../../../infrastructure/monaco/monacoWorkerRoute';

const AUTO_FORMAT_KEY = 'microteia:scriptEditorAutoFormat';
export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  extraLib?: string;
  minHeight?: string;
  language?: CodeEditorLanguage;
  readOnly?: boolean;
}

export interface CodeEditorViewModel {
  value: string;
  modelPath: string;
  language: CodeEditorLanguage;
  /** Há o que formatar: a linguagem tem serviço e o texto é de quem o vê. */
  canFormat: boolean;
  autoFormat: boolean;
  toggleAutoFormat: () => void;
  handleFormat: () => void;
  handleMount: OnMount;
  handleChange: OnChange;
  editorOptions: Monaco.editor.IStandaloneEditorConstructionOptions;
  minHeight: string;
}

export const useCodeEditorViewModel = (props: CodeEditorProps): CodeEditorViewModel => {
  const { value, onChange, extraLib, minHeight = '420px', language = 'typescript', readOnly = false } = props;
  const theme = useTheme();

  const instanceId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const modelPath =
    language === 'json'
      ? `file:///microteia-params-${instanceId}.json`
      : language === 'markdown'
        ? `file:///microteia-text-${instanceId}.md`
        : `file:///microteia-script-${instanceId}.tsx`;  // .tsx para reconhecer JSX!

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const extraLibRef = useRef<Monaco.IDisposable | null>(null);

  const [autoFormat, setAutoFormat] = useState<boolean>(
    () => localStorage.getItem(AUTO_FORMAT_KEY) !== 'false',
  );

  useEffect(() => {
    localStorage.setItem(AUTO_FORMAT_KEY, autoFormat ? 'true' : 'false');
  }, [autoFormat]);

  const applyExtraLib = useCallback((monaco: typeof Monaco, lib: string | undefined) => {
    extraLibRef.current?.dispose();
    extraLibRef.current = lib
      ? monaco.typescript.typescriptDefaults.addExtraLib(lib, 'file:///node_modules/@types/microteia-extension-api/index.d.ts')
      : null;
  }, []);

  const handleMount = useCallback<OnMount>(
    (editor, monaco) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      applyExtraLib(monaco, extraLib);
      applyEditorTheme(monaco, theme);
    },
    [applyExtraLib, extraLib, theme],
  );

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    applyEditorTheme(monaco, theme);
  }, [theme]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    applyExtraLib(monaco, extraLib);
  }, [applyExtraLib, extraLib]);

  useEffect(() => () => extraLibRef.current?.dispose(), []);

  const handleChange = useCallback<OnChange>(
    (nextValue) => onChange(nextValue ?? ''),
    [onChange],
  );

  const toggleAutoFormat = useCallback(() => setAutoFormat((prev) => !prev), []);

  const handleFormat = useCallback(() => {
    void editorRef.current?.getAction('editor.action.formatDocument')?.run();
  }, []);

  const editorOptions = useMemo<Monaco.editor.IStandaloneEditorConstructionOptions>(
    () => ({
      fontFamily: theme.fonts.mono,
      fontSize: 13,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      tabSize: 2,
      formatOnType: autoFormat,
      formatOnPaste: autoFormat,
      wordWrap: 'on',
      lineNumbers: 'on',
      renderLineHighlight: 'line',
      padding: { top: 12, bottom: 12 },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
      fixedOverflowWidgets: true,
      readOnly,
    }),
    [theme.fonts.mono, autoFormat, readOnly],
  );

  return {
    value,
    modelPath,
    language,
    canFormat: !readOnly && !LANGUAGES_WITHOUT_SERVICE.has(language),
    autoFormat,
    toggleAutoFormat,
    handleFormat,
    handleMount,
    handleChange,
    editorOptions,
    minHeight,
  };
};
