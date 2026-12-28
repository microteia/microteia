import type * as Monaco from 'monaco-editor';
import type { Theme } from '../../shared/styles/theme';

const THEME_NAME = 'microteia-script';

const hexWithAlpha = (hex: string, alpha: number): string => {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${a}`;
};

const isDarkColor = (hex: string): boolean => {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
};

const buildMonacoTheme = (theme: Theme): Monaco.editor.IStandaloneThemeData => ({
  base: isDarkColor(theme.colors.background) ? 'vs-dark' : 'vs',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': theme.colors.inputBackground,
    'editor.foreground': theme.colors.text,
    'editorLineNumber.foreground': theme.colors.textMuted,
    'editorLineNumber.activeForeground': theme.colors.textSecondary,
    'editor.lineHighlightBackground': theme.colors.surfaceHover,
    'editor.selectionBackground': hexWithAlpha(theme.colors.primary, 0.35),
    'editor.inactiveSelectionBackground': hexWithAlpha(theme.colors.primary, 0.2),
    'editor.selectionHighlightBackground': hexWithAlpha(theme.colors.primary, 0.18),
    'editorCursor.foreground': theme.colors.primary,
    'editorIndentGuide.background': theme.colors.border,
    'editorWidget.background': theme.colors.surface,
    'editorWidget.border': theme.colors.border,
    'editorSuggestWidget.background': theme.colors.surface,
    'editorSuggestWidget.border': theme.colors.border,
    'editorSuggestWidget.selectedBackground': theme.colors.surfaceHover,
    'editorHoverWidget.background': theme.colors.surface,
    'editorHoverWidget.border': theme.colors.border,
    'input.background': theme.colors.inputBackground,
    'input.border': theme.colors.border,
  },
});

/** O tema do Monaco é global: todo editor aberto usa o mesmo, e aplicá-lo de novo não muda nada. */
export const applyEditorTheme = (monaco: typeof Monaco, theme: Theme): void => {
  monaco.editor.defineTheme(THEME_NAME, buildMonacoTheme(theme));
  monaco.editor.setTheme(THEME_NAME);
};
