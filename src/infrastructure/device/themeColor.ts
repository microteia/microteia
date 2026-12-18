/**
 * A cor que o navegador usa fora da página: a barra de status do Android e a barra da aba do Safari.
 *
 * O manifesto fixa uma cor na instalação, e ela não muda com o tema: com um tema escuro, a barra do
 * alto ficava clara em cima de uma tela escura (#169). A meta é lida a cada mudança, então segue o
 * tema em vigor — inclusive o automático quando o aparelho troca de claro para escuro.
 */
export const applyThemeColor = (color: string): void => {
  if (typeof document === 'undefined' || !color) return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = color;
};
