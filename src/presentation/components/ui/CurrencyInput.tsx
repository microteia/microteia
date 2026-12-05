import React from 'react';
import { Input } from './Input';
import { parseCurrencyDigits } from '../../../utils/formatters';
import { useLocaleFormat } from '../../shared/i18n/useT';

export interface CurrencyInputProps {
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
}

/**
 * Moeda e formato vêm do idioma do escritório, como nas listas e nos relatórios: o placeholder era
 * `R$ 0,00` fixo, e o mesmo escritório via `R$` no formulário e `$` no relatório (#118). O placeholder
 * padrão é o zero formatado, que mostra símbolo e separadores sem frase nenhuma para traduzir.
 */
export const CurrencyInput: React.FC<CurrencyInputProps> = ({
  value,
  onChange,
  placeholder,
  disabled,
  id,
}) => {
  const { formatMoney, currency } = useLocaleFormat();
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange(parseCurrencyDigits(e.target.value, currency));
  };

  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      value={value !== null ? formatMoney(value) : ''}
      onChange={handleChange}
      placeholder={placeholder ?? formatMoney(0)}
      disabled={disabled}
    />
  );
};
