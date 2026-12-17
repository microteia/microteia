import styled from 'styled-components';
import type { DefaultTheme } from 'styled-components';
import type { CardAlign, CardFieldVariant, CardGap, CardJustify, CardTextSize, CardTone } from '../../../../domain/schema/ui/cardTemplate';

const toneColor = (theme: DefaultTheme, tone: CardTone): string => ({
  default: theme.colors.text,
  muted: theme.colors.textMuted,
  primary: theme.colors.primary,
  success: theme.colors.success,
  warning: theme.colors.warning,
  danger: theme.colors.danger,
})[tone];

const FLEX_ALIGN: Record<CardAlign, string> = { start: 'flex-start', center: 'center', end: 'flex-end' };
const FLEX_JUSTIFY: Record<CardJustify, string> = { start: 'flex-start', between: 'space-between', end: 'flex-end' };

export const S = {
  Reading: styled.div`
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: ${({ theme }) => theme.spacing.md};
    min-width: 0;
  `,

  Group: styled.section`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    min-width: 0;
  `,

  SectionTitle: styled.h2`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Fields: styled.dl`
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    margin: 0;
  `,

  Field: styled.div`
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
  `,

  Label: styled.dt`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Value: styled.dd`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.md};
    color: ${({ theme }) => theme.colors.text};
    overflow-wrap: anywhere;
  `,

  /** O texto longo mantém as quebras de linha que a pessoa digitou. */
  Text: styled.span`
    white-space: pre-wrap;
  `,

  Pills: styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  /** A área de toque sai da margem: crescendo a linha, o rótulo ao lado ficaria fora do lugar. */
  Link: styled.a`
    display: inline-block;
    padding-block: ${({ theme }) => theme.spacing.xs};
    margin-block: -${({ theme }) => theme.spacing.xs};
    color: ${({ theme }) => theme.colors.primary};
  `,

  References: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.md};
  `,

  ReferenceButton: styled.button`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${({ theme }) => theme.spacing.sm};
    padding-block: ${({ theme }) => theme.spacing.sm};
    margin-block: -${({ theme }) => theme.spacing.sm};
    text-align: left;
    font-size: inherit;
    color: ${({ theme }) => theme.colors.primary};
  `,

  Row: styled.div<{ $gap: CardGap; $align?: CardAlign; $justify?: CardJustify; $wrap: boolean }>`
    display: flex;
    gap: ${({ theme, $gap }) => theme.spacing[$gap]};
    align-items: ${({ $align }) => FLEX_ALIGN[$align ?? 'start']};
    justify-content: ${({ $justify }) => FLEX_JUSTIFY[$justify ?? 'start']};
    flex-wrap: ${({ $wrap }) => ($wrap ? 'wrap' : 'nowrap')};
    min-width: 0;
  `,

  Stack: styled.div<{ $gap: CardGap }>`
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: ${({ theme, $gap }) => theme.spacing[$gap]};
    min-width: 0;
  `,

  Section: styled.div<{ $gap: CardGap }>`
    display: flex;
    flex-direction: column;
    gap: ${({ theme, $gap }) => theme.spacing[$gap]};
    padding: ${({ theme }) => theme.spacing.md};
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    min-width: 0;
  `,

  Spacer: styled.div`
    flex: 1;
  `,

  Divider: styled.hr`
    width: 100%;
    margin: 0;
    border: none;
    border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  `,

  /** Numa linha sem `justify`, os campos dividem a largura: dois valores longos não empurram um ao outro para fora. */
  PlacedField: styled.div<{ $even: boolean }>`
    display: flex;
    align-items: flex-start;
    gap: ${({ theme }) => theme.spacing.sm};
    flex: ${({ $even }) => ($even ? '1 1 0' : '0 1 auto')};
    min-width: 0;
  `,

  FieldIcon: styled.span`
    display: inline-flex;
    flex-shrink: 0;
    padding-top: 2px;
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  FieldBody: styled.div`
    flex: 1;
    min-width: 0;
  `,

  FieldLabel: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  FieldValue: styled.div<{ $variant: CardFieldVariant; $size?: CardTextSize }>`
    font-size: ${({ theme, $size }) => theme.fontSizes[$size ?? 'md']};
    font-weight: ${({ $variant }) => ($variant === 'strong' ? 600 : 400)};
    color: ${({ theme, $variant }) => toneColor(theme, $variant === 'muted' ? 'muted' : 'default')};
    overflow-wrap: anywhere;
  `,

  FixedText: styled.span<{ $tone: CardTone; $size?: CardTextSize }>`
    font-size: ${({ theme, $size }) => theme.fontSizes[$size ?? 'sm']};
    color: ${({ theme, $tone }) => toneColor(theme, $tone)};
    min-width: 0;
  `,

  Icon: styled.span<{ $tone: CardTone }>`
    display: inline-flex;
    flex-shrink: 0;
    color: ${({ theme, $tone }) => toneColor(theme, $tone)};
  `,

  AllFields: styled.button`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${({ theme }) => theme.spacing.sm};
    min-height: 44px;
    padding: 0 ${({ theme }) => theme.spacing.md};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 500;
    text-align: left;
    color: ${({ theme }) => theme.colors.textSecondary};
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
  `,
};
