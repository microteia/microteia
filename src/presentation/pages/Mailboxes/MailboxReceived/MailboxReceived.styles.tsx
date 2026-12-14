import styled from 'styled-components';
import type { MailRunTone } from '../mailRunStatus';

const COLUMNS = '140px minmax(0, 1fr) minmax(0, 1.2fr)';

export const S = {
  Body: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.md};
  `,

  Description: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textSecondary};
    line-height: 1.5;
  `,

  Empty: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Header: styled.div`
    display: grid;
    grid-template-columns: ${COLUMNS};
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.xs} 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Rows: styled.div`
    display: flex;
    flex-direction: column;
    max-height: 50vh;
    overflow-y: auto;
    border-top: 1px solid ${({ theme }) => theme.colors.border};
  `,

  Row: styled.div`
    display: grid;
    grid-template-columns: ${COLUMNS};
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.sm} 0;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    font-size: ${({ theme }) => theme.fontSizes.xs};
  `,

  Date: styled.div`
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Message: styled.div`
    display: flex;
    flex-direction: column;
    min-width: 0;
  `,

  Sender: styled.div`
    color: ${({ theme }) => theme.colors.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,

  Subject: styled.div`
    color: ${({ theme }) => theme.colors.textSecondary};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,

  Deliveries: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Delivery: styled.div<{ $tone: MailRunTone }>`
    color: ${({ theme, $tone }) => ({
      ok: theme.colors.success,
      bad: theme.colors.danger,
      warn: theme.colors.warning,
      muted: theme.colors.textSecondary,
    })[$tone]};
  `,

  DeliveryWorkflow: styled.span`
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
    margin-right: ${({ theme }) => theme.spacing.xs};
  `,

  RunsLink: styled.button`
    margin-left: ${({ theme }) => theme.spacing.xs};
    padding: 0;
    border: none;
    background: none;
    color: ${({ theme }) => theme.colors.primary};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    cursor: pointer;
  `,

  More: styled.div`
    display: flex;
    justify-content: center;
  `,
};
