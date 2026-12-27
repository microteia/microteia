import styled from 'styled-components';

export const S = {
  Wrapper: styled.div`
    position: relative;
    padding: ${({ theme }) => theme.spacing.sm};
    border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  `,

  /** Com o teclado aberto, cinco arquivos empilhados tomariam a tela: a lista rola. */
  Files: styled.div`
    display: flex;
    flex-direction: column;
    max-height: 180px;
    overflow-y: auto;
    gap: ${({ theme }) => theme.spacing.xs};
    padding-bottom: ${({ theme }) => theme.spacing.xs};
  `,

  File: styled.div<{ $failed: boolean }>`
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.xs};
    border: 1px solid ${({ theme, $failed }) => ($failed ? theme.colors.danger : theme.colors.border)};
    border-radius: ${({ theme }) => theme.borderRadius.md};
  `,

  Preview: styled.img`
    flex-shrink: 0;
    width: 36px;
    height: 36px;
    object-fit: cover;
    border-radius: ${({ theme }) => theme.borderRadius.sm};
  `,

  FileIcon: styled.span`
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 36px;
    height: 36px;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  FileText: styled.div`
    flex: 1;
    min-width: 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
  `,

  FileName: styled.div`
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: ${({ theme }) => theme.colors.text};
  `,

  FileDetail: styled.div`
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  HiddenInput: styled.input`
    display: none;
  `,

  Tools: styled.div`
    display: flex;
    flex-shrink: 0;
  `,

  Tool: styled.button`
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border-radius: ${({ theme }) => theme.borderRadius.md};
    color: ${({ theme }) => theme.colors.textSecondary};

    &:hover:not(:disabled) {
      background: ${({ theme }) => theme.colors.surfaceHover};
    }

    &:disabled {
      opacity: 0.4;
      cursor: default;
    }

    @media (max-width: 720px) {
      width: 44px;
      height: 44px;
    }
  `,

  /** No celular o texto fica com a largura toda, e os botões descem para a linha de baixo. */
  Box: styled.div<{ $stacked: boolean }>`
    display: flex;
    flex-wrap: ${({ $stacked }) => ($stacked ? 'wrap' : 'nowrap')};
    justify-content: space-between;

    & > textarea {
      order: ${({ $stacked }) => ($stacked ? -1 : 0)};
      flex-basis: ${({ $stacked }) => ($stacked ? '100%' : '0')};
    }
    align-items: flex-end;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: ${({ theme }) => theme.spacing.xs};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    background: ${({ theme }) => theme.colors.inputBackground};
    transition: border-color ${({ theme }) => theme.transitions.fast};

    &:focus-within {
      border-color: ${({ theme }) => theme.colors.primary};
    }
  `,

  Input: styled.textarea`
    flex: 1;
    min-width: 0;
    min-height: 24px;
    max-height: 200px;
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.sm};
    border: none;
    outline: none;
    resize: none;
    background: transparent;
    color: ${({ theme }) => theme.colors.text};
    font-family: inherit;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    line-height: 1.5;

    &::placeholder {
      color: ${({ theme }) => theme.colors.textMuted};
    }
  `,

  Action: styled.button<{ $stop: boolean }>`
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border-radius: ${({ theme }) => theme.borderRadius.md};
    color: ${({ theme }) => theme.colors.white};
    background: ${({ theme, $stop }) => ($stop ? theme.colors.danger : theme.colors.primary)};
    transition: background ${({ theme }) => theme.transitions.fast};

    &:hover:not(:disabled) {
      background: ${({ theme, $stop }) => ($stop ? theme.colors.danger : theme.colors.primaryHover)};
    }

    &:disabled {
      opacity: 0.4;
      cursor: default;
    }

    @media (max-width: 720px) {
      width: 44px;
      height: 44px;
    }
  `,

  Suggestions: styled.ul`
    position: absolute;
    left: ${({ theme }) => theme.spacing.sm};
    right: ${({ theme }) => theme.spacing.sm};
    bottom: calc(100% - ${({ theme }) => theme.spacing.xs});
    margin: 0;
    padding: ${({ theme }) => theme.spacing.xs};
    list-style: none;
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    box-shadow: 0 8px 24px ${({ theme }) => theme.colors.shadow};
    z-index: 5;
    max-height: 40vh;
    overflow-y: auto;
  `,

  /** O nome fica acima da descrição: o de uma skill vai a 64 caracteres, e lado a lado ele espremia o texto. */
  Suggestion: styled.li`
    display: flex;
    flex-direction: column;
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.sm};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    cursor: pointer;

    @media (max-width: 720px) {
      justify-content: center;
      min-height: 44px;
    }

    &:hover {
      background: ${({ theme }) => theme.colors.surfaceHover};
    }
  `,

  CommandName: styled.span`
    font-family: ${({ theme }) => theme.fonts.mono};
    color: ${({ theme }) => theme.colors.primary};
    overflow-wrap: anywhere;
  `,

  CommandDescription: styled.span`
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    color: ${({ theme }) => theme.colors.textSecondary};
  `,
};
