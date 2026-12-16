import styled from 'styled-components';

export const S = {
  Wrapper: styled.div`
    flex-shrink: 0;
    padding: ${({ theme }) => theme.spacing.sm} ${({ theme }) => theme.spacing.md};
    border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  `,
};
