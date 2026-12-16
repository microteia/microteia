import styled from 'styled-components';

export const S = {
  Card: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.sm};
    background: ${({ theme }) => theme.colors.surface};
  `,

  Tool: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Target: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
    overflow-wrap: anywhere;
  `,

  On: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textSecondary};
    overflow-wrap: anywhere;
  `,

  Rows: styled.dl`
    margin: 0;
    display: flex;
    flex-direction: column;
  `,

  Row: styled.div`
    padding: ${({ theme }) => theme.spacing.xs} 0;

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
  `,

  Label: styled.dt`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  /** Riscado, e em cima do novo: a ordem de leitura é a da mudança, e funciona na largura do telefone. */
  Before: styled.dd`
    margin: 0;
    max-height: 120px;
    overflow-y: auto;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
    text-decoration: line-through;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  `,

  After: styled.dd<{ $muted: boolean }>`
    margin: 0;
    max-height: 200px;
    overflow-y: auto;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: ${({ $muted }) => ($muted ? 400 : 500)};
    color: ${({ theme, $muted }) => ($muted ? theme.colors.textMuted : theme.colors.text)};
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  `,

  Raw: styled.details`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  RawToggle: styled.summary`
    cursor: pointer;

    @media (max-width: 720px) {
      padding: ${({ theme }) => theme.spacing.sm} 0;
    }
  `,

  RawInput: styled.pre`
    margin: ${({ theme }) => theme.spacing.xs} 0 0;
    padding: ${({ theme }) => theme.spacing.sm};
    max-height: 200px;
    overflow: auto;
    border-radius: ${({ theme }) => theme.borderRadius.sm};
    background: ${({ theme }) => theme.colors.background};
    font-family: ${({ theme }) => theme.fonts.mono};
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  `,
};
