import styled from 'styled-components';

export const S = {
  Page: styled.div`
    height: 100%;
    overflow-y: auto;
  `,

  Brand: styled.header`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.md};
    padding: ${({ theme }) => theme.spacing.md};
  `,

  Logo: styled.img`
    width: 40px;
    height: 40px;
    object-fit: contain;
    flex-shrink: 0;
  `,

  BrandText: styled.div`
    display: flex;
    flex-direction: column;
    min-width: 0;
  `,

  BrandName: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.lg};
    font-weight: 700;
    color: ${({ theme }) => theme.colors.text};
  `,

  Tenant: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,

  List: styled.nav`
    display: flex;
    flex-direction: column;
    margin: 0 ${({ theme }) => theme.spacing.md} ${({ theme }) => theme.spacing.md};
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.lg};
    overflow: hidden;
  `,

  Item: styled.button`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.md};
    min-height: 56px;
    padding: 0 ${({ theme }) => theme.spacing.md};
    text-align: left;
    color: ${({ theme }) => theme.colors.text};
    font-size: ${({ theme }) => theme.fontSizes.md};

    & + & { border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle}; }
    &:active { background: ${({ theme }) => theme.colors.surfaceHover}; }
  `,

  ItemIcon: styled.span`
    display: flex;
    color: ${({ theme }) => theme.colors.primary};
    flex-shrink: 0;
  `,

  ItemLabel: styled.span`
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  `,

  Count: styled.span`
    min-width: 24px;
    padding: 2px ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    background: ${({ theme }) => theme.colors.primary};
    color: ${({ theme }) => theme.colors.white};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    text-align: center;
  `,

  Chevron: styled.span`
    display: flex;
    color: ${({ theme }) => theme.colors.textMuted};
    flex-shrink: 0;
  `,

  Empty: styled.div`
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing['2xl']} ${({ theme }) => theme.spacing.lg};
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  EmptyIcon: styled.span`
    font-size: ${({ theme }) => theme.fontSizes['3xl']};
  `,

  EmptyTitle: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.md};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
  `,
};
