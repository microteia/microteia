import styled from 'styled-components';

export const S = {
  Page: styled.div`
    height: 100%;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.md};
    padding: ${({ theme }) => theme.spacing.md};
  `,

  Card: styled.div`
    flex-shrink: 0;
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    overflow: hidden;
  `,

  Row: styled.button`
    width: 100%;
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.md};
    min-height: 52px;
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    text-align: left;
    font-size: ${({ theme }) => theme.fontSizes.md};
    color: ${({ theme }) => theme.colors.text};

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
    &:active { background: ${({ theme }) => theme.colors.surfaceHover}; }
  `,

  Person: styled.span`
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  `,

  Name: styled.span`
    font-weight: 600;
    overflow-wrap: anywhere;
  `,

  Muted: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
    overflow-wrap: anywhere;
  `,

  Label: styled.span`
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  `,

  Check: styled.span`
    display: flex;
    color: ${({ theme }) => theme.colors.primary};
  `,

  SectionTitle: styled.h2`
    margin-bottom: ${({ theme }) => theme.spacing.sm};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,
};
