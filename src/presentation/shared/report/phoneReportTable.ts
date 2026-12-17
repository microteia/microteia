import { css } from 'styled-components';

/**
 * A tabela de relatório no celular: ela rola dentro da própria moldura, com a primeira coluna no lugar — sem
 * isso, dois toques para o lado deixam números sem assunto. A tabela toma a largura do conteúdo, e não a da
 * moldura: espremida, cada texto viraria uma palavra por linha antes de ela rolar.
 */
export const phoneTable = css`
  width: max-content;
  min-width: 100%;
`;

/** Uma coluna de texto: até esta largura numa linha só, e daí em diante quebra. */
export const phoneTextCell = css`
  max-width: 14rem;
  overflow-wrap: break-word;
`;

/**
 * A primeira coluna. O traço à direita é sombra porque, com as bordas da tabela unidas, a borda de uma célula
 * fixa rola com as outras e some. O fundo tem de ser opaco, ou o que rola aparece por baixo dela; e ela para em
 * 40% da tela, para o nome comprido não ocupar a moldura inteira.
 */
export const phonePinnedCell = (background: string) => css`
  position: sticky;
  left: 0;
  z-index: 1;
  max-width: 40vw;
  white-space: normal;
  overflow-wrap: break-word;
  background: ${background};
  box-shadow: inset -1px 0 ${({ theme }) => theme.colors.border};
`;
