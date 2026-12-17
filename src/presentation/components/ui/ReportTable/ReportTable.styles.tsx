import styled, { css } from 'styled-components';
import type { ReportHighlightTone } from '../../../../domain/schema/report/reportSpec';
import { reportToneBackground } from '../../../shared/report/reportTone';
import { phonePinnedCell, phoneTable, phoneTextCell } from '../../../shared/report/phoneReportTable';

export const S = {
  Scroll: styled.div`
    overflow-x: auto;
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    background: ${({ theme }) => theme.colors.surface};
  `,
  Table: styled.table<{ $phone: boolean }>`
    width: 100%;
    border-collapse: collapse;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.text};
    ${({ $phone }) => $phone && phoneTable}
  `,
  Head: styled.thead`
    background: ${({ theme }) => theme.colors.inputBackground};
  `,
  Th: styled.th<{ $numeric?: boolean; $pinned?: boolean }>`
    text-align: ${({ $numeric }) => ($numeric ? 'right' : 'left')};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
    padding: 10px 14px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    white-space: nowrap;
    ${({ theme, $pinned }) => $pinned && phonePinnedCell(theme.colors.inputBackground)}
  `,
  Row: styled.tr<{ $subtotal?: boolean; $band?: boolean }>`
    background: ${({ theme, $subtotal, $band }) =>
    ($subtotal || $band ? theme.colors.inputBackground : 'transparent')};
    /* A faixa que ABRE um grupo é a única linha com traço acima: é ela que separa um grupo do
       anterior, e sem isso a lista agrupada vira uma lista corrida com títulos no meio. */
    border-top: ${({ theme, $band }) => ($band ? `2px solid ${theme.colors.border}` : 'none')};

    &:hover {
      background: ${({ theme }) => theme.colors.surfaceHover};
    }
  `,
  Td: styled.td<{
    $numeric?: boolean;
    $level?: number;
    $strong?: boolean;
    $tone?: ReportHighlightTone;
    $clickable?: boolean;
    $phone?: boolean;
    $pinned?: boolean;
  }>`
    text-align: ${({ $numeric }) => ($numeric ? 'right' : 'left')};
    padding: 9px 14px;
    padding-left: ${({ $level, $numeric }) => ($numeric ? 14 : 14 + (($level ?? 0) * 18))}px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    font-weight: ${({ $strong }) => ($strong ? 600 : 400)};
    font-variant-numeric: tabular-nums;
    background: ${({ theme, $tone }) => reportToneBackground(theme, $tone)};
    cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'default')};
    text-decoration: ${({ $clickable }) => ($clickable ? 'underline dotted' : 'none')};
    /* O valor em moeda tem um espaço no meio, e "R$" numa linha com "600,00" na outra não é um número. */
    ${({ $numeric }) => $numeric && css`white-space: nowrap;`}
    ${({ $phone, $numeric }) => $phone && !$numeric && phoneTextCell}
    ${({ theme, $pinned, $strong }) => $pinned
    && phonePinnedCell($strong ? theme.colors.inputBackground : theme.colors.surface)}
  `,
  /** O texto da faixa fica à vista enquanto a linha dele rola: ele atravessa colunas que não cabem na tela. */
  Band: styled.span<{ $phone: boolean }>`
    ${({ $phone }) => $phone && css`
      position: sticky;
      left: 14px;
      display: inline-block;
      max-width: calc(100vw - 72px);
    `}
  `,
  TotalRow: styled.tr`
    background: ${({ theme }) => theme.colors.inputBackground};
  `,
  TotalTd: styled.td<{ $numeric?: boolean; $tone?: ReportHighlightTone; $pinned?: boolean }>`
    text-align: ${({ $numeric }) => ($numeric ? 'right' : 'left')};
    padding: 11px 14px;
    border-top: 2px solid ${({ theme }) => theme.colors.border};
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    background: ${({ theme, $tone }) => reportToneBackground(theme, $tone)};
    ${({ $numeric }) => $numeric && css`white-space: nowrap;`}
    ${({ theme, $pinned }) => $pinned && phonePinnedCell(theme.colors.inputBackground)}
  `,
  Empty: styled.p`
    margin: 0;
    padding: 28px 14px;
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
