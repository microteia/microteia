import styled from 'styled-components';

export const S = {
  List: styled.div`
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    background: ${({ theme }) => theme.colors.surface};
  `,

  Row: styled.button`
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    grid-template-areas:
      'avatar name badges when'
      'avatar preview preview unread';
    align-items: center;
    column-gap: ${({ theme }) => theme.spacing.md};
    row-gap: ${({ theme }) => theme.spacing.xs};
    width: 100%;
    padding: ${({ theme }) => theme.spacing.md};
    border: none;
    background: none;
    color: inherit;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: background ${({ theme }) => theme.transitions.fast};

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
    &:hover { background: ${({ theme }) => theme.colors.surfaceHover}; }
    &:focus-visible {
      outline: 2px solid ${({ theme }) => theme.colors.primary};
      outline-offset: -2px;
    }

    @media (max-width: 720px) {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'avatar name when'
        'avatar preview unread'
        'avatar badges badges';
    }
  `,

  Avatar: styled.span`
    grid-area: avatar;
    align-self: start;
  `,

  Name: styled.span<{ $unread: boolean }>`
    grid-area: name;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: ${({ theme }) => theme.fontSizes.md};
    font-weight: ${({ $unread }) => ($unread ? 700 : 500)};
    color: ${({ theme }) => theme.colors.text};
  `,

  Badges: styled.span`
    grid-area: badges;
    min-width: 0;
  `,

  When: styled.span<{ $unread: boolean }>`
    grid-area: when;
    justify-self: end;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: ${({ $unread }) => ($unread ? 600 : 400)};
    color: ${({ theme, $unread }) => ($unread ? theme.colors.primary : theme.colors.textMuted)};
  `,

  Preview: styled.span<{ $unread: boolean }>`
    grid-area: preview;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme, $unread }) => ($unread ? theme.colors.text : theme.colors.textSecondary)};
  `,

  Unread: styled.span`
    grid-area: unread;
    justify-self: end;
    min-width: ${({ theme }) => theme.spacing.lg};
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme }) => theme.colors.primary};
    color: ${({ theme }) => theme.colors.white};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    line-height: 1.6;
    text-align: center;
  `,
};
