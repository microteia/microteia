import styled from 'styled-components';

export const S = {
  Panel: styled.div`
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.md};
  `,

  Header: styled.header`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.sm};
    padding-bottom: ${({ theme }) => theme.spacing.sm};
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  `,

  Back: styled.button`
    display: none;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    border: none;
    background: none;
    color: ${({ theme }) => theme.colors.text};
    cursor: pointer;

    @media (max-width: 720px) { display: flex; }
  `,

  Heading: styled.div`
    flex: 1;
    min-width: 0;
  `,

  Title: styled.h2`
    margin: 0;
    overflow-wrap: anywhere;
    font-size: ${({ theme }) => theme.fontSizes.md};
    color: ${({ theme }) => theme.colors.text};
  `,

  Subtitle: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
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

  Messages: styled.div`
    display: flex;
    flex-direction: column-reverse;
    flex: 1;
    min-height: 0;
    gap: ${({ theme }) => theme.spacing.sm};
    overflow-y: auto;
  `,

  Empty: styled.p`
    margin: auto;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Composer: styled.div<{ $note: boolean }>`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.sm};
    border: 1px solid ${({ theme, $note }) => ($note ? theme.colors.warning : theme.colors.border)};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    background: ${({ theme, $note }) => ($note ? theme.colors.warningLight : theme.colors.surface)};
  `,

  Modes: styled.div`
    display: flex;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Mode: styled.button<{ $active: boolean }>`
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.sm};
    border: none;
    border-bottom: 2px solid ${({ theme, $active }) => ($active ? theme.colors.primary : 'transparent')};
    background: none;
    color: ${({ theme, $active }) => ($active ? theme.colors.text : theme.colors.textMuted)};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    cursor: pointer;

    @media (max-width: 720px) { min-height: 44px; }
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
