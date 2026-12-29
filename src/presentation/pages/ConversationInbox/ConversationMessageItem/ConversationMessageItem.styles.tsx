import styled from 'styled-components';
import type { DefaultTheme } from 'styled-components';
import type { ConversationMessageSide } from './ConversationMessageItem.viewmodel';

const background = (theme: DefaultTheme, side: ConversationMessageSide): string =>
  ({ in: theme.colors.surface, out: theme.colors.primaryLight, note: theme.colors.warningLight })[side];

export const S = {
  Bubble: styled.article<{ $side: ConversationMessageSide }>`
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: ${({ theme }) => theme.spacing.xs};
    align-self: ${({ $side }) => ($side === 'in' ? 'flex-start' : 'flex-end')};
    max-width: 80%;
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    border: 1px ${({ $side }) => ($side === 'note' ? 'dashed' : 'solid')} ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    background: ${({ theme, $side }) => background(theme, $side)};
  `,

  Author: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Quote: styled.blockquote`
    margin: 0;
    padding-left: ${({ theme }) => theme.spacing.sm};
    border-left: 3px solid ${({ theme }) => theme.colors.border};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
    overflow-wrap: anywhere;
  `,

  Text: styled.p`
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.text};
  `,

  Meta: styled.span<{ $failed: boolean }>`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme, $failed }) => ($failed ? theme.colors.danger : theme.colors.textMuted)};
    overflow-wrap: anywhere;
  `,
};
