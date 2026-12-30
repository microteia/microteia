import styled from 'styled-components';

export const S = {
  Media: styled.div`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  ImageLink: styled.a`
    display: flex;
    align-self: flex-start;
    max-width: 100%;
  `,

  Image: styled.img`
    max-width: 100%;
    max-height: ${({ theme }) => theme.listCard.minWidth.md};
    border-radius: ${({ theme }) => theme.borderRadius.sm};
  `,

  Audio: styled.audio`
    max-width: 100%;
  `,

  Video: styled.video`
    max-width: 100%;
    max-height: ${({ theme }) => theme.listCard.minWidth.md};
    border-radius: ${({ theme }) => theme.borderRadius.sm};
  `,

  Link: styled.a`
    display: inline-flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.sm};
    padding: ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.sm};
    background: ${({ theme }) => theme.colors.surface};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.primary};
    overflow-wrap: anywhere;
  `,

  Notice: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};
