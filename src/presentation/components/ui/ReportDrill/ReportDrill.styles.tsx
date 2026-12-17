import styled from 'styled-components';
import { phonePinnedCell, phoneTable, phoneTextCell } from '../../../shared/report/phoneReportTable';

export const S = {
  Notice: styled.p`
    margin: 0 0 ${({ theme }) => theme.spacing.sm};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
  /** No celular o diálogo é a tela inteira, e quem rola para baixo é ele: duas rolagens juntas prendem o dedo. */
  Scroll: styled.div<{ $phone: boolean }>`
    max-height: ${({ $phone }) => ($phone ? 'none' : '60vh')};
    overflow: auto;
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
  `,
  Table: styled.table<{ $phone: boolean }>`
    width: 100%;
    border-collapse: collapse;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.text};
    ${({ $phone }) => $phone && phoneTable}
  `,
  Th: styled.th<{ $pinned: boolean }>`
    position: sticky;
    top: 0;
    text-align: left;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
    background: ${({ theme }) => theme.colors.inputBackground};
    padding: 9px 12px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    white-space: nowrap;
    ${({ theme, $pinned }) => $pinned && phonePinnedCell(theme.colors.inputBackground)}
  `,
  Row: styled.tr`
    cursor: pointer;

    &:hover {
      background: ${({ theme }) => theme.colors.surfaceHover};
    }
  `,
  Td: styled.td<{ $phone: boolean; $pinned: boolean; $numeric: boolean }>`
    padding: 8px 12px;
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    white-space: ${({ $numeric }) => ($numeric ? 'nowrap' : 'normal')};
    ${({ $phone }) => $phone && phoneTextCell}
    ${({ theme, $pinned }) => $pinned && phonePinnedCell(theme.colors.surface)}
  `,
  Empty: styled.p`
    margin: 0;
    padding: 24px 12px;
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
