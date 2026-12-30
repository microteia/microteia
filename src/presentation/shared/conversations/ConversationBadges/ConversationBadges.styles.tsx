import styled from 'styled-components';
import type { DefaultTheme } from 'styled-components';
import type { ConversationSituation } from '../../../../domain/services/conversationInbox';

export type ConversationTone = ConversationSituation;

/** A fila é o que pede alguém, e a minha é o que pede a mim: só as duas têm cor. */
const colors = (theme: DefaultTheme, tone: ConversationTone): string => ({
  queue: `background: ${theme.colors.warningLight}; border-color: ${theme.colors.warning}; color: ${theme.colors.text};`,
  mine: `background: ${theme.colors.primaryLight}; border-color: ${theme.colors.primaryLight}; color: ${theme.colors.primary};`,
  others: `background: ${theme.colors.surfaceHover}; border-color: ${theme.colors.borderSubtle}; color: ${theme.colors.textSecondary};`,
  closed: `background: transparent; border-color: ${theme.colors.border}; color: ${theme.colors.textMuted};`,
})[tone];

export const S = {
  Badges: styled.span`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
    min-width: 0;
  `,

  Status: styled.span<{ $tone: ConversationTone }>`
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border: 1px solid;
    border-radius: ${({ theme }) => theme.borderRadius.full};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 500;
    line-height: 1.6;
    ${({ theme, $tone }) => colors(theme, $tone)}
  `,

  Tag: styled.span<{ $color: string }>`
    display: inline-flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    color: ${({ theme }) => theme.colors.textSecondary};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    line-height: 1.6;
  `,

  Dot: styled.span<{ $color: string }>`
    width: ${({ theme }) => theme.spacing.sm};
    height: ${({ theme }) => theme.spacing.sm};
    flex-shrink: 0;
    border-radius: 50%;
    background: ${({ $color }) => $color};
  `,

  Channel: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
