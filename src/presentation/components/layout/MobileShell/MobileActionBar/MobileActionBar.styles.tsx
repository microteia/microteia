import styled, { css } from 'styled-components';
import { phoneOverlay, phoneSheet } from '../../../../shared/phoneDialog';

const icon = css<{ $on: boolean }>`
  display: flex;
  flex-shrink: 0;
  color: ${({ $on, theme }) => ($on ? theme.colors.primary : 'inherit')};
`;

export const S = {
  Bar: styled.div`
    display: flex;
    flex-shrink: 0;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    background: ${({ theme }) => theme.colors.surface};
    border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  `,

  Action: styled.button<{ $danger: boolean }>`
    flex: 1;
    min-width: 0;
    min-height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.sm};
    border: 1px solid ${({ theme, $danger }) => ($danger ? theme.colors.danger : theme.colors.border)};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    background: ${({ theme }) => theme.colors.surface};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    line-height: 1.2;
    color: ${({ theme, $danger }) => ($danger ? theme.colors.danger : theme.colors.text)};

    &:active { background: ${({ theme }) => theme.colors.surfaceHover}; }
    &:disabled { opacity: 0.5; }
  `,

  /** Duas linhas e não mais: a barra não pode crescer com o nome que o escritório deu à ação. */
  ActionLabel: styled.span`
    min-width: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    text-align: left;
  `,

  Icon: styled.span<{ $on: boolean }>`${icon}`,

  More: styled.button`
    width: 48px;
    min-height: 48px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    color: ${({ theme }) => theme.colors.text};

    &:active { background: ${({ theme }) => theme.colors.surfaceHover}; }
  `,

  Overlay: styled.div`
    position: fixed;
    z-index: 1000;
    display: flex;
    align-items: flex-end;
    background: ${({ theme }) => theme.colors.overlay};
    ${phoneOverlay}
  `,

  Sheet: styled.div`
    display: flex;
    flex-direction: column;
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    ${phoneSheet}
  `,

  Row: styled.button<{ $danger: boolean }>`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.md};
    min-height: 52px;
    flex-shrink: 0;
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.lg};
    text-align: left;
    overflow-wrap: anywhere;
    font-size: ${({ theme }) => theme.fontSizes.md};
    color: ${({ theme, $danger }) => ($danger ? theme.colors.danger : theme.colors.text)};

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
    &:active { background: ${({ theme }) => theme.colors.surfaceHover}; }
    &:disabled { opacity: 0.5; }
  `,
};
