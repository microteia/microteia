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

  Group: styled.section`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
  `,

  SectionTitle: styled.h2`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Fields: styled.dl`
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    margin: 0;
  `,

  Field: styled.div`
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
  `,

  Label: styled.dt`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Value: styled.dd`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.md};
    color: ${({ theme }) => theme.colors.text};
    overflow-wrap: anywhere;
  `,

  /** O texto longo mantém as quebras de linha que a pessoa digitou. */
  Text: styled.span`
    white-space: pre-wrap;
  `,

  Link: styled.a`
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    color: ${({ theme }) => theme.colors.primary};
  `,

  References: styled.div`
    display: flex;
    flex-direction: column;
  `,

  ReferenceButton: styled.button`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${({ theme }) => theme.spacing.sm};
    min-height: 40px;
    text-align: left;
    font-size: inherit;
    color: ${({ theme }) => theme.colors.primary};
  `,
};
