import { useCallback, useMemo } from 'react';
import { useOptionalLocale } from '../../../stores/useLocale';
import type { MessageParams, TranslateFn } from '../../../domain/schema/i18n/messages';
import { qualifyKey, translate } from '../../../domain/schema/i18n/messages';
import { resolveLabel } from '../../../domain/schema/i18n/messageRef';
import {
  compareTextFor,
  currencyForLocale,
  formatDateFor,
  formatDateTimeFor,
  formatDayFor,
  formatLongDateFor,
  formatMoneyFor,
  formatNumberFor,
  formatShortWhenFor,
  formatTimeFor,
} from '../../../domain/schema/i18n/localeFormat';

export type { TranslateFn };

/**
 * O tradutor de um NAMESPACE. `useT('core.ui')` devolve um `t('nav.settings')` que resolve
 * `core.ui/nav.settings` — o namespace some das ~4.000 chamadas e reaparece só onde importa.
 *
 * Uma chave com `/` é absoluta e ignora o namespace, que é como uma extensão reaproveita um texto do
 * núcleo (`t('core.ui/action.save')`) em vez de traduzir de novo o que já está traduzido.
 *
 * > Este hook é a ÚNICA exceção à regra "a View só chama `use[Nome]ViewModel()`". Traduzir é leitura
 * > pura de apresentação — sem estado, sem ref, sem efeito —, e obrigar cada literal a atravessar o
 * > ViewModel dobraria a interface de todo ViewModel do projeto sem separar nada que já não esteja
 * > separado. `useState`/`useEffect`/`useRef` na View continuam proibidos.
 */
export const useT = (namespace: string): TranslateFn => {
  const { catalog } = useOptionalLocale();
  return useCallback(
    (key, params) => translate(catalog, qualifyKey(namespace, key), params),
    [catalog, namespace],
  );
};

/**
 * Resolve um rótulo DECLARATIVO — o que vem de uma tela, de um campo ou de uma contribuição, e que
 * pode ser tanto uma referência (`@com.acme.docs/screen.title`) quanto o texto que o escritório
 * digitou. Texto comum passa intacto: é o que mantém o dado do escritório fora da tradução.
 */
export const useLabel = (): ((value: string | null | undefined, params?: MessageParams) => string) => {
  const { catalog } = useOptionalLocale();
  return useCallback((value, params) => resolveLabel(catalog, value, params), [catalog]);
};

export interface LocaleFormatters {
  formatDate: (value: unknown) => string;
  formatDateTime: (value: unknown) => string;
  /** A data por extenso — "13 de agosto de 2026" —, para cartão e cabeçalho de detalhe. */
  formatLongDate: (value: unknown) => string;
  formatTime: (value: unknown) => string;
  /** "hoje", "ontem" ou a data por extenso. */
  formatDay: (value: unknown, now: number) => string;
  /** A hora, se foi hoje; a data curta, se não foi. */
  formatShortWhen: (value: unknown, now: number) => string;
  formatNumber: (value: number | null | undefined, options?: Intl.NumberFormatOptions) => string;
  formatMoney: (value: number | null | undefined, currency?: string) => string;
  compareText: (a: string, b: string) => number;
  /** A moeda padrão do idioma corrente, para quem precisa exibi-la sem escolher uma. */
  currency: string;
}

/** As formatações já presas ao idioma corrente, para não repetir `locale` em cada chamada. */
export const useLocaleFormat = (): LocaleFormatters => {
  const { locale } = useOptionalLocale();
  return useMemo(
    () => ({
      formatDate: (value) => formatDateFor(locale, value),
      formatDateTime: (value) => formatDateTimeFor(locale, value),
      formatLongDate: (value) => formatLongDateFor(locale, value),
      formatTime: (value) => formatTimeFor(locale, value),
      formatDay: (value, now) => formatDayFor(locale, value, now),
      formatShortWhen: (value, now) => formatShortWhenFor(locale, value, now),
      formatNumber: (value, options) => formatNumberFor(locale, value, options),
      formatMoney: (value, currency) => formatMoneyFor(locale, value, currency ?? currencyForLocale(locale)),
      compareText: (a, b) => compareTextFor(locale, a, b),
      currency: currencyForLocale(locale),
    }),
    [locale],
  );
};
