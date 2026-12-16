import styled from 'styled-components';

export const S = {
  Panel: styled.div<{ $hidden: boolean }>`
    position: absolute;
    inset: 0;
    display: ${({ $hidden }) => ($hidden ? 'none' : 'flex')};
    flex-direction: column;
    min-height: 0;
  `,

  Loading: styled.div`
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
  `,

  Failure: styled.div`
    padding: ${({ theme }) => theme.spacing.md};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.danger};
  `,
};
