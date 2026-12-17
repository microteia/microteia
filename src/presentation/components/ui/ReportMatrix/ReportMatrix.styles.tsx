import styled, { css } from 'styled-components';
import type { ReportHighlightTone } from '../../../../domain/schema/report/reportSpec';
import { reportToneBackground } from '../../../shared/report/reportTone';
import { phoneTable } from '../../../shared/report/phoneReportTable';

/** A coluna de grupos já fica no lugar; na tela estreita ela também precisa deixar espaço para os números. */
const narrowGroup = css`
  max-width: 40vw;
  white-space: normal;
  overflow-wrap: break-word;
  box-shadow: inset -1px 0 ${({ theme }) => theme.colors.border};
`;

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
  CornerTh: styled.th<{ $phone: boolean }>`
    text-align: left;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
    padding: 10px 14px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    border-right: 1px solid ${({ theme }) => theme.colors.border};
    white-space: nowrap;
    position: sticky;
    left: 0;
    z-index: 1;
    background: ${({ theme }) => theme.colors.inputBackground};
    ${({ $phone }) => $phone && narrowGroup}
  `,
  ColumnTh: styled.th<{ $span?: number }>`
    text-align: right;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
    padding: 10px 14px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    white-space: nowrap;
  `,
  MeasureTh: styled.th`
    text-align: right;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 500;
    color: ${({ theme }) => theme.colors.textMuted};
    padding: 6px 14px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    white-space: nowrap;
  `,
  Row: styled.tr<{ $subtotal?: boolean }>`
    background: ${({ theme, $subtotal }) => ($subtotal ? theme.colors.inputBackground : theme.colors.surface)};

    &:hover {
      background: ${({ theme }) => theme.colors.surfaceHover};
    }
  `,
  RowTh: styled.th<{ $level?: number; $strong?: boolean; $clickable?: boolean; $phone: boolean }>`
    text-align: left;
    font-weight: ${({ $strong }) => ($strong ? 600 : 400)};
    padding: 9px 14px;
    padding-left: ${({ $level }) => 14 + (($level ?? 0) * 18)}px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    border-right: 1px solid ${({ theme }) => theme.colors.border};
    white-space: nowrap;
    position: sticky;
    left: 0;
    z-index: 1;
    /* Herda o da linha, que por isso tem de ser opaco: transparente, os números rolavam por baixo do nome. */
    background: inherit;
    cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'default')};
    ${({ $phone }) => $phone && narrowGroup}
  `,
  Td: styled.td<{ $strong?: boolean; $tone?: ReportHighlightTone; $clickable?: boolean }>`
    text-align: right;
    padding: 9px 14px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    font-weight: ${({ $strong }) => ($strong ? 600 : 400)};
    font-variant-numeric: tabular-nums;
    background: ${({ theme, $tone }) => reportToneBackground(theme, $tone)};
    cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'default')};
    white-space: nowrap;
  `,
  TotalRow: styled.tr`
    background: ${({ theme }) => theme.colors.inputBackground};
  `,
  TotalTh: styled.th<{ $phone: boolean }>`
    text-align: left;
    padding: 11px 14px;
    border-top: 2px solid ${({ theme }) => theme.colors.border};
    border-right: 1px solid ${({ theme }) => theme.colors.border};
    font-weight: 700;
    white-space: nowrap;
    position: sticky;
    left: 0;
    z-index: 1;
    background: ${({ theme }) => theme.colors.inputBackground};
    ${({ $phone }) => $phone && narrowGroup}
  `,
  TotalTd: styled.td<{ $tone?: ReportHighlightTone }>`
    text-align: right;
    padding: 11px 14px;
    border-top: 2px solid ${({ theme }) => theme.colors.border};
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    background: ${({ theme, $tone }) => reportToneBackground(theme, $tone)};
    white-space: nowrap;
  `,
  Empty: styled.p`
    margin: 0;
    padding: 28px 14px;
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
