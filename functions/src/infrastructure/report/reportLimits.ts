/**
 * Os tetos do relatório.
 *
 * A varredura é maior que a do passo "Buscar Registros" (300) porque um total precisa ser um total:
 * somar as primeiras cem linhas e chamar isso de faturamento é a única falha deste desenho que o
 * leitor não tem como notar. E é POR ISSO que existe teto de qualquer forma — a estratégia
 * índice-free varre documento a documento, e o que não cabe é DITO, nunca escondido.
 */
export const REPORT_MAX_SCAN = 2000;

/** Teto de grupos devolvidos. Acima dele, `completeGroups` sai falso e a tela avisa. */
export const REPORT_MAX_GROUPS = 500;

/** Teto de colunas do pivô. Uma dimensão de coluna com 5000 valores derrubaria a tela. */
export const REPORT_MAX_COLUMNS = 50;

/** Teto de registros do relatório tabular. */
export const REPORT_MAX_RECORDS = 500;

/**
 * Teto de GRUPOS de um rollup lidos por execução (#62). Maior que o da varredura porque o documento do grupo
 * é pequeno e já é uma soma: o balancete de um ano de uma empresa com 200 contas são 2.400 grupos. Acima
 * disto, o resultado sai parcial e diz — um filtro sobre uma chave do grupo desce ao banco e estreita a
 * leitura.
 *
 * Era 5.000 enquanto os grupos chegavam numa leitura só. Lidos em páginas e dobrados a cada uma (#126), o que
 * fica em memória é só o que entra na conta, e o teto passou a medir o custo: o estoque de 1.500 produtos em
 * 12 meses são 18.000 grupos.
 */
export const REPORT_ROLLUP_MAX_GROUPS = 25000;

/** Grupos por página da leitura do rollup — um documento pequeno, e uma ida ao banco a cada mil. */
export const REPORT_ROLLUP_PAGE = 1000;
