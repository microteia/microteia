// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from 'styled-components';
import { baseDarkTheme } from '../../../shared/styles/theme';
import { LocaleContext } from '../../../stores/useLocale';
import { emptyCatalog } from '../../../domain/schema/i18n/messages';
import { resetAmbientLocale, setAmbientLocale } from '../../../domain/schema/i18n/localeGate';
import { CurrencyInput } from './CurrencyInput';

const renderIn = (locale: string, value: number | null, onChange: (value: number | null) => void = () => {}) => {
  setAmbientLocale(locale);
  return render(
    <ThemeProvider theme={baseDarkTheme}>
      <LocaleContext.Provider
        value={{ locale, preferred: locale, available: [locale], catalog: emptyCatalog(locale), setLocale: () => {} }}
      >
        <CurrencyInput id="amount" value={value} onChange={onChange} />
      </LocaleContext.Provider>
    </ThemeProvider>,
  );
};

afterEach(() => {
  cleanup();
  resetAmbientLocale();
});

describe('CurrencyInput — moeda do idioma do escritório (#118)', () => {
  it('em inglês, o placeholder e o valor saem em dólar, como no relatório', () => {
    renderIn('en', 2199.5);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('$2,199.50');
    expect(input.placeholder).toBe('$0.00');
  });

  it('em pt-BR, continua em reais', () => {
    renderIn('pt-BR', 2199.5);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('R$ 2.199,50');
    expect(input.placeholder).toBe('R$ 0,00');
  });

  it('o placeholder declarado no campo prevalece', () => {
    setAmbientLocale('en');
    render(
      <ThemeProvider theme={baseDarkTheme}>
        <CurrencyInput value={null} onChange={() => {}} placeholder="Amount" />
      </ThemeProvider>,
    );
    expect((screen.getByRole('textbox') as HTMLInputElement).placeholder).toBe('Amount');
  });

  it('os dígitos digitados são centavos numa moeda com centavos', () => {
    const onChange = vi.fn();
    renderIn('en', null, onChange);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '$12.345' } });
    expect(onChange).toHaveBeenCalledWith(123.45);
  });

  /** Dividir sempre por 100 fazia "1234" virar 12,34 — exibido como "$12" — numa moeda sem centavos. */
  it('os dígitos digitados são a unidade inteira numa moeda sem centavos', () => {
    const onChange = vi.fn();
    renderIn('es-CL', null, onChange);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '1234' } });
    expect(onChange).toHaveBeenCalledWith(1234);
  });
});
