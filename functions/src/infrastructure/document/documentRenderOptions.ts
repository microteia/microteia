/**
 * A memória de toda function que GERA documento: a callable da geração, a da prévia e o MCP. A lista
 * longa de um PDF (#129) passa pela paginação inteira do `pdfmake` — 10.000 linhas de tabela chegaram a
 * ~400 MB medidos, antes de somar os registros hidratados e o código das functions —, e os 512 MiB de
 * antes derrubariam a instância no meio do arquivo, sem resposta nenhuma para quem pediu.
 */
export const DOCUMENT_RENDER_MEMORY = '1GiB' as const;
