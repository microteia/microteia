import styled from 'styled-components';

export const S = {
  Badge: styled.span<{ $verified: boolean }>`
    display: inline-flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border: 1px solid ${({ theme, $verified }) => ($verified ? theme.colors.success : theme.colors.border)};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    color: ${({ theme, $verified }) => ($verified ? theme.colors.success : theme.colors.textMuted)};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    line-height: 1.6;
    white-space: nowrap;
  `,

  Ask: styled.button`
    padding: 0;
    border: none;
    background: none;
    color: ${({ theme }) => theme.colors.primary};
    font-family: inherit;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    white-space: nowrap;
    cursor: pointer;

    &:hover { text-decoration: underline; }

    @media (max-width: 720px) { min-height: 44px; }
  `,

  Options: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.md};
  `,

  Option: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.md};
    border: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    border-radius: ${({ theme }) => theme.borderRadius.md};
  `,

  Heading: styled.h3`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.text};
  `,

  Record: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};

    & + & {
      padding-top: ${({ theme }) => theme.spacing.sm};
      border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    }
  `,

  Name: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
    overflow-wrap: anywhere;
  `,

  Text: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    line-height: 1.5;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,
};
