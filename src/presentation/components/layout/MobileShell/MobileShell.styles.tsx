import styled, { css } from 'styled-components';
import { phoneVisibleArea } from '../../../shared/phoneDialog';

export const S = {
  /**
   * `dvh`, e não `vh`: com a barra do navegador à vista, `100vh` é maior que a tela e a barra de baixo fica
   * escondida. O campo de texto tem 16px porque abaixo disso o iPhone amplia a página ao focá-lo, e não
   * desfaz depois.
   */
  Root: styled.div<{ $typing: boolean }>`
    display: flex;
    flex-direction: column;
    height: 100dvh;
    overflow: hidden;
    background: ${({ theme }) => theme.colors.background};
    -webkit-tap-highlight-color: transparent;
    ${({ $typing }) => $typing && css`${phoneVisibleArea}`}

    input, textarea, select { font-size: ${({ theme }) => theme.fontSizes.md}; }
  `,

  Header: styled.header`
    display: flex;
    align-items: center;
    min-height: 52px;
    flex-shrink: 0;
    padding-right: ${({ theme }) => theme.spacing.md};
    background: ${({ theme }) => theme.colors.surface};
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  `,

  Back: styled.button`
    width: 48px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: ${({ theme }) => theme.colors.text};
  `,

  Title: styled.div<{ $inset: boolean }>`
    flex: 1;
    min-width: 0;
    padding-left: ${({ theme, $inset }) => ($inset ? theme.spacing.md : 0)};
    font-size: ${({ theme }) => theme.fontSizes.lg};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,

  Body: styled.main`
    position: relative;
    flex: 1;
    min-height: 0;
  `,

  Pane: styled.div<{ $active: boolean }>`
    display: ${({ $active }) => ($active ? 'block' : 'none')};
    height: 100%;
    overflow: hidden;
  `,

  Centered: styled.div`
    display: flex;
    justify-content: center;
    padding: ${({ theme }) => theme.spacing['2xl']} 0;
  `,

  Notice: styled.div`
    padding: ${({ theme }) => theme.spacing.md};
  `,

  Bar: styled.nav<{ $hidden: boolean }>`
    display: ${({ $hidden }) => ($hidden ? 'none' : 'flex')};
    flex-shrink: 0;
    padding-bottom: env(safe-area-inset-bottom);
    background: ${({ theme }) => theme.colors.surface};
    border-top: 1px solid ${({ theme }) => theme.colors.border};
  `,

  BarItem: styled.button<{ $active: boolean }>`
    flex: 1;
    min-width: 0;
    min-height: 56px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: ${({ $active }) => ($active ? 600 : 400)};
    color: ${({ theme, $active }) => ($active ? theme.colors.primary : theme.colors.textMuted)};
  `,

  BarIcon: styled.span`
    position: relative;
    display: flex;
    font-size: ${({ theme }) => theme.fontSizes['2xl']};
  `,

  BarBadge: styled.span`
    position: absolute;
    top: -4px;
    left: 60%;
    min-width: 18px;
    padding: 0 4px;
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme }) => theme.colors.danger};
    color: ${({ theme }) => theme.colors.white};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    line-height: 18px;
    text-align: center;
  `,
};
