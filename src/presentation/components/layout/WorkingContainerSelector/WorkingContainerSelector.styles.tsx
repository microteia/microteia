import styled from 'styled-components';

export const S = {
  Wrapper: styled.div`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
  `,
  Label: styled.span`
    color: ${({ theme }) => theme.colors.textSecondary};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    white-space: nowrap;
  `,
};
