import styled from 'styled-components';

export const S = {
  Page: styled.div`
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  `,

  Centered: styled.div`
    display: flex;
    justify-content: center;
    padding: ${({ theme }) => theme.spacing['2xl']} 0;
  `,

  Notice: styled.div`
    padding: ${({ theme }) => theme.spacing.md};
  `,

  Header: styled.div`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.md};
    padding: ${({ theme }) => theme.spacing.md};
    flex-shrink: 0;
  `,

  Avatar: styled.div`
    width: 44px;
    height: 44px;
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme }) => theme.colors.primary};
    color: ${({ theme }) => theme.colors.white};
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  `,

  Identity: styled.div`
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  `,

  Title: styled.h1`
    font-size: ${({ theme }) => theme.fontSizes.lg};
    font-weight: 700;
    color: ${({ theme }) => theme.colors.text};
    overflow-wrap: anywhere;
  `,

  Subtitle: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
    overflow-wrap: anywhere;
  `,

  Pills: styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Tabs: styled.div`
    display: flex;
    flex-shrink: 0;
    overflow-x: auto;
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    scrollbar-width: none;

    &::-webkit-scrollbar { display: none; }
  `,

  Tab: styled.button<{ $active: boolean }>`
    min-height: 44px;
    padding: 0 ${({ theme }) => theme.spacing.md};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
    color: ${({ $active, theme }) => ($active ? theme.colors.primary : theme.colors.textSecondary)};
    border-bottom: 2px solid ${({ $active, theme }) => ($active ? theme.colors.primary : 'transparent')};
  `,

  Content: styled.div`
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.md};
    padding: ${({ theme }) => theme.spacing.md};
  `,

  /** Não encolhe: num contêiner flex, o cartão do editor de anotação, que corta o excesso, sumia até a barra. */
  Panel: styled.div`
    flex-shrink: 0;
  `,
};
