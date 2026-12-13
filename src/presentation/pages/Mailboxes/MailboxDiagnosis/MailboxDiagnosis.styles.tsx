import styled from 'styled-components';
import type { DiagnosisTone } from './MailboxDiagnosis.viewmodel';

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

  Search: styled.div`
    display: grid;
    grid-template-columns: 2fr 2fr 1fr auto;
    align-items: end;
    gap: ${({ theme }) => theme.spacing.sm};
  `,

  Field: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Label: styled.label`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 500;
    color: ${({ theme }) => theme.colors.text};
  `,

  Workflows: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.sm};
    border: 1px solid ${({ theme }) => theme.colors.border};
  `,

  WorkflowName: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
  `,

  WorkflowState: styled.span`
    margin-left: ${({ theme }) => theme.spacing.xs};
    font-weight: 400;
    color: ${({ theme }) => theme.colors.warning};
  `,

  Origin: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Note: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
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
    grid-template-columns: 140px minmax(0, 1fr) minmax(0, 1.4fr);
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.sm} 0;
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
    font-size: ${({ theme }) => theme.fontSizes.xs};
  `,

  Header: styled.div`
    display: grid;
    grid-template-columns: 140px minmax(0, 1fr) minmax(0, 1.4fr);
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.xs} 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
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

  Outcomes: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Outcome: styled.div<{ $tone: DiagnosisTone }>`
    color: ${({ theme, $tone }) => ({
      ok: theme.colors.success,
      bad: theme.colors.danger,
      warn: theme.colors.warning,
      muted: theme.colors.textSecondary,
    })[$tone]};
  `,

  OutcomeWorkflow: styled.span`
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

  Empty: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
