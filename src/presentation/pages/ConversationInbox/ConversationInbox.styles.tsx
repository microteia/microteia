import styled from 'styled-components';

export const S = {
  Page: styled.div`
    display: flex;
    height: 100%;
    min-height: 0;
  `,

  Sidebar: styled.aside<{ $hiddenOnPhone: boolean }>`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    width: ${({ theme }) => theme.listCard.minWidth.md};
    flex-shrink: 0;
    min-height: 0;
    padding: ${({ theme }) => theme.spacing.md};
    border-right: 1px solid ${({ theme }) => theme.colors.borderSubtle};

    @media (max-width: 720px) {
      width: 100%;
      border-right: none;
      display: ${({ $hiddenOnPhone }) => ($hiddenOnPhone ? 'none' : 'flex')};
    }
  `,

  Main: styled.section<{ $hiddenOnPhone: boolean }>`
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;

    @media (max-width: 720px) {
      display: ${({ $hiddenOnPhone }) => ($hiddenOnPhone ? 'none' : 'flex')};
    }
  `,

  Filters: styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Filter: styled.button<{ $active: boolean }>`
    padding: ${({ theme }) => theme.spacing.xs} ${({ theme }) => theme.spacing.sm};
    border: 1px solid ${({ theme, $active }) => ($active ? theme.colors.primary : theme.colors.border)};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme, $active }) => ($active ? theme.colors.primaryLight : 'transparent')};
    color: ${({ theme, $active }) => ($active ? theme.colors.primary : theme.colors.textSecondary)};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    cursor: pointer;

    @media (max-width: 720px) { min-height: 44px; }
  `,

  List: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
    overflow-y: auto;
    min-height: 0;
  `,

  Row: styled.button<{ $selected: boolean }>`
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    border: 1px solid ${({ theme, $selected }) => ($selected ? theme.colors.primary : theme.colors.borderSubtle)};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    background: ${({ theme, $selected }) => ($selected ? theme.colors.surfaceHover : theme.colors.surface)};
    text-align: left;
    cursor: pointer;

    &:hover { background: ${({ theme }) => theme.colors.surfaceHover}; }
  `,

  RowTop: styled.span`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${({ theme }) => theme.spacing.sm};
  `,

  Name: styled.span<{ $unread: boolean }>`
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: ${({ $unread }) => ($unread ? 700 : 500)};
    color: ${({ theme }) => theme.colors.text};
  `,

  When: styled.span`
    flex-shrink: 0;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Preview: styled.span`
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Unread: styled.span`
    flex-shrink: 0;
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme }) => theme.colors.primary};
    color: ${({ theme }) => theme.colors.white};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
  `,

  Meta: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Empty: styled.p`
    margin: auto;
    padding: ${({ theme }) => theme.spacing.lg};
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
