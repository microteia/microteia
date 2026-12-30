import styled from 'styled-components';
import type { DefaultTheme } from 'styled-components';
import type { ConversationDeliveryStatus } from '../../../../domain/schema/conversation/conversation';
import type { ConversationMessageSide } from './ConversationMessageItem.viewmodel';

const background = (theme: DefaultTheme, side: ConversationMessageSide): string =>
  ({ in: theme.colors.surfaceHover, out: theme.colors.primaryLight, note: theme.colors.warningLight })[side];

const deliveryColor = (theme: DefaultTheme, status: ConversationDeliveryStatus): string => {
  if (status === 'failed') return theme.colors.danger;
  return status === 'read' ? theme.colors.info : theme.colors.textMuted;
};

export const S = {
  Day: styled.span`
    align-self: center;
    margin: ${({ theme }) => theme.spacing.md} 0 ${({ theme }) => theme.spacing.xs};
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.md};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme }) => theme.colors.surfaceHover};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};

    &::first-letter { text-transform: uppercase; }
  `,

  Bubble: styled.article<{ $side: ConversationMessageSide; $grouped: boolean }>`
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: ${({ theme }) => theme.spacing.xs};
    align-self: ${({ $side }) => ($side === 'in' ? 'flex-start' : 'flex-end')};
    max-width: 75%;
    margin-top: ${({ theme, $grouped }) => ($grouped ? '0' : theme.spacing.sm)};
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    border: 1px ${({ theme, $side }) => ($side === 'note' ? `dashed ${theme.colors.warning}` : `solid ${theme.colors.borderSubtle}`)};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    border-top-left-radius: ${({ theme, $side, $grouped }) => ($side === 'in' && !$grouped ? theme.spacing.xs : theme.borderRadius.lg)};
    border-top-right-radius: ${({ theme, $side, $grouped }) => ($side !== 'in' && !$grouped ? theme.spacing.xs : theme.borderRadius.lg)};
    background: ${({ theme, $side }) => background(theme, $side)};

    @media (max-width: 720px) { max-width: 88%; }
  `,

  Author: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Quote: styled.blockquote`
    margin: 0;
    padding-left: ${({ theme }) => theme.spacing.sm};
    border-left: 3px solid ${({ theme }) => theme.colors.primary};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
    overflow-wrap: anywhere;
  `,

  Text: styled.p`
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    line-height: 1.5;
    color: ${({ theme }) => theme.colors.text};
  `,

  Meta: styled.span`
    display: inline-flex;
    align-items: center;
    align-self: flex-end;
    gap: ${({ theme }) => theme.spacing.xs};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    line-height: 1;
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Delivery: styled.span<{ $status: ConversationDeliveryStatus }>`
    display: inline-flex;
    color: ${({ theme, $status }) => deliveryColor(theme, $status)};
  `,

  Failure: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.danger};
    overflow-wrap: anywhere;
  `,
};
