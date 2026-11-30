// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from 'styled-components';
import { baseDarkTheme } from '../../../shared/styles/theme';
import type { SettingsProperty } from '../../../domain/schema/settings';

// O texto que uma extensão declara numa propriedade é REFERÊNCIA ao catálogo dela.
const CATALOG: Record<string, string> = {
  '@x.example/config.senders.placeholder': 'sender@example.com',
  '@x.example/config.enabled': 'Read the inbox',
};
const resolve = (value: string | null | undefined) => (value ? CATALOG[value] ?? value : '');
const translateKey = (key: string) => key;

vi.mock('../../shared/i18n/useT', () => ({ useT: () => translateKey, useLabel: () => resolve, useLocaleFormat: () => ({}) }));
vi.mock('../../../stores/useLocale', () => ({ useLocale: () => ({ available: [], locale: 'en', preferred: null }) }));
vi.mock('../../../stores/useTheme', () => ({ useTheme: () => ({ available: [] }), AUTOMATIC_THEME: 'automatic' }));
vi.mock('../../../stores/useSettings', () => ({ useSettings: () => ({ values: {} }) }));

const { SettingsField } = await import('./SettingsField');

const field = (property: Omit<SettingsProperty, 'scopes'>) => render(
  <ThemeProvider theme={baseDarkTheme}>
    <SettingsField property={{ scopes: ['tenant'], ...property }} value={undefined} disabled={false} onChange={() => {}} />
  </ThemeProvider>,
);

describe('Configurações — texto declarado pela extensão no editor da propriedade (#85)', () => {
  it('o `itemPlaceholder` de uma `stringList` sai traduzido', () => {
    field({ key: 'xMail.senders', label: '@x.example/config.senders', type: 'stringList', default: [], itemPlaceholder: '@x.example/config.senders.placeholder' });
    expect(screen.getByPlaceholderText('sender@example.com')).toBeTruthy();
  });

  it('sem `itemPlaceholder`, a `stringList` mostra o texto do catálogo do núcleo', () => {
    field({ key: 'xMail.senders', label: 'Senders', type: 'stringList', default: [] });
    expect(screen.getByPlaceholderText('settings.list.item.placeholder')).toBeTruthy();
  });

  it('o rótulo da caixa de seleção de uma propriedade `boolean` sai traduzido', () => {
    field({ key: 'xMail.enabled', label: '@x.example/config.enabled', type: 'boolean', default: false });
    expect(screen.getByText('Read the inbox')).toBeTruthy();
  });
});
