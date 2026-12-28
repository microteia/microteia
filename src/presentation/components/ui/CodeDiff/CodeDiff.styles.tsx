import styled from 'styled-components';

export const S = {
  Wrapper: styled.div`
    height: 360px;
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    overflow: hidden;
  `,
};
