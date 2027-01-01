import { contactValues } from '../../schema/notificationContacts';

/** Menos que isto é ramal ou número incompleto, e casaria com muita gente. */
const MIN_DIGITS = 8;
const MAX_COUNTRY_AND_AREA = 5;

const digitsOf = (value: string): string => value.replace(/\D+/g, '').replace(/^0+/, '');

/** Como o número pode estar escrito no cadastro: com o país, só com a área, ou sem nenhum dos dois. */
export const phoneSearchTerms = (phones: readonly string[]): string[] => {
  const terms = new Set<string>();
  for (const digits of phones.map(digitsOf)) {
    for (let cut = 0; cut <= MAX_COUNTRY_AND_AREA && digits.length - cut >= MIN_DIGITS; cut += 1) terms.add(digits.slice(cut));
  }
  return [...terms];
};

/** O mesmo número, escrito com mais ou com menos prefixo. */
export const isSamePhone = (stored: unknown, phones: readonly string[]): boolean => {
  const values = contactValues(stored).map(digitsOf).filter((digits) => digits.length >= MIN_DIGITS);
  return values.some((value) => phones.map(digitsOf).some((phone) => phone.endsWith(value) || value.endsWith(phone)));
};
