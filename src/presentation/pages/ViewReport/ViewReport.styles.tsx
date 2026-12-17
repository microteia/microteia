import styled from 'styled-components';

export const S = {
  Page: styled.div<{ $phone: boolean }>`
    padding: ${({ theme, $phone }) => ($phone ? theme.spacing.md : theme.spacing.lg)};
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.md};
  `,
};
