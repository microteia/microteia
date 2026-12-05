import styled from 'styled-components';

export const S = {
  Wrapper: styled.div`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
  `,
  Icon: styled.span`
    display: inline-flex;
    align-items: center;
    color: ${({ theme }) => theme.colors.primary};
  `,
};
