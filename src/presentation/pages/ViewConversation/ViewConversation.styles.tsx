import styled from 'styled-components';

export const S = {
  Page: styled.div`
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  `,

  Header: styled.header`
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: ${({ theme }) => theme.spacing.md};
    padding: ${({ theme }) => theme.spacing.md} ${({ theme }) => theme.spacing.lg};
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    background: ${({ theme }) => theme.colors.surface};

    @media (max-width: 720px) { padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md}; }
  `,

  Heading: styled.div`
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
    min-width: 0;
  `,

  Title: styled.h2`
    margin: 0;
    overflow-wrap: anywhere;
    font-size: ${({ theme }) => theme.fontSizes.lg};
    line-height: 1.2;
    color: ${({ theme }) => theme.colors.text};
  `,

  Subtitle: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Badges: styled.div`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Actions: styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: ${({ theme }) => theme.spacing.xs};

    @media (max-width: 720px) {
      flex-basis: 100%;

      > button { min-height: 44px; }
    }
  `,

  /** De baixo para cima: a conversa abre na última mensagem, e carregar as antigas não a tira do lugar. */
  Messages: styled.div`
    display: flex;
    flex-direction: column-reverse;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: ${({ theme }) => theme.spacing.md} ${({ theme }) => theme.spacing.lg};

    @media (max-width: 720px) { padding: ${({ theme }) => theme.spacing.md}; }
  `,

  Column: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
    width: 100%;
    max-width: 860px;
    margin: 0 auto auto;
  `,

  Older: styled.div`
    align-self: center;
  `,

  Centered: styled.div`
    margin: auto;
    padding: ${({ theme }) => theme.spacing.lg};
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Footer: styled.div`
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.lg} ${({ theme }) => theme.spacing.md};

    @media (max-width: 720px) { padding: ${({ theme }) => theme.spacing.sm}; }
  `,

  Composer: styled.div<{ $note: boolean }>`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    width: 100%;
    max-width: 860px;
    margin: 0 auto;
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    border: 1px solid ${({ theme, $note }) => ($note ? theme.colors.warning : theme.colors.border)};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    background: ${({ theme, $note }) => ($note ? theme.colors.warningLight : theme.colors.surface)};

    &:focus-within { border-color: ${({ theme, $note }) => ($note ? theme.colors.warning : theme.colors.primary)}; }
  `,

  Modes: styled.div`
    display: flex;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Mode: styled.button<{ $active: boolean }>`
    display: inline-flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.sm};
    border: none;
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme, $active }) => ($active ? theme.colors.surfaceHover : 'transparent')};
    color: ${({ theme, $active }) => ($active ? theme.colors.text : theme.colors.textMuted)};
    font-family: inherit;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: ${({ $active }) => ($active ? 600 : 400)};
    cursor: pointer;

    @media (max-width: 720px) { min-height: 44px; }
  `,

  Draft: styled.textarea`
    width: 100%;
    min-height: 44px;
    max-height: 30vh;
    padding: 0;
    border: none;
    outline: none;
    background: none;
    color: ${({ theme }) => theme.colors.text};
    font-family: inherit;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    line-height: 1.5;
    resize: none;
    field-sizing: content;

    &::placeholder { color: ${({ theme }) => theme.colors.textMuted}; }

    /* Abaixo de 16px o iOS amplia a página ao focar. */
    @media (max-width: 720px) { font-size: ${({ theme }) => theme.fontSizes.md}; }
  `,

  Blocked: styled.p`
    margin: 0;
    padding-bottom: ${({ theme }) => theme.spacing.xs};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  SendRow: styled.div`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${({ theme }) => theme.spacing.sm};
  `,

  Hint: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
