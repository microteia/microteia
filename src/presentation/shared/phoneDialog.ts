import { useEffect, useState } from 'react';
import { css } from 'styled-components';

const TOP = '--phone-viewport-top';
const HEIGHT = '--phone-viewport-height';

/** O teclado tira bem mais que isto da tela; a barra de endereço que recolhe, bem menos. */
const KEYBOARD_MIN_PX = 150;

/**
 * Mantém em variáveis de CSS a parte da tela que o teclado deixa à vista. `100dvh` não serve para isso: no
 * iPhone, e no Chrome do Android, o teclado cobre a página sem encolhê-la, e o botão de confirmar de um
 * diálogo ficaria atrás dele. Só a casca do celular chama, e fora dela as variáveis não existem.
 *
 * Devolve se o teclado está aberto: é quando a tela que se escreve abre mão da barra de baixo.
 */
export const usePhoneViewport = (): boolean => {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.documentElement;
    const update = (): void => {
      style.setProperty(TOP, `${viewport.offsetTop}px`);
      style.setProperty(HEIGHT, `${viewport.height}px`);
      // Vezes a escala: ampliar a página com os dedos também encolhe a parte à vista, e não é o teclado.
      setKeyboardOpen(window.innerHeight - viewport.height * viewport.scale > KEYBOARD_MIN_PX);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      style.removeProperty(TOP);
      style.removeProperty(HEIGHT);
    };
  }, []);

  return keyboardOpen;
};

/** A tela em que se escreve: presa à parte que o teclado deixa à vista, para o campo não ficar atrás dele. */
export const phoneVisibleArea = css`
  position: fixed;
  left: 0;
  right: 0;
  top: var(${TOP}, 0px);
  height: var(${HEIGHT}, 100dvh);
`;

/** O fundo de um diálogo no celular: exatamente a parte da tela que o teclado deixa à vista. */
export const phoneOverlay = css`
  inset: auto;
  left: 0;
  top: var(${TOP}, 0px);
  width: 100%;
  height: var(${HEIGHT}, 100dvh);
  padding: 0;
  backdrop-filter: none;
`;

/** O diálogo que ocupa esse espaço inteiro. */
export const phoneFullScreen = css`
  width: 100%;
  max-width: none;
  height: 100%;
  max-height: none;
  border: none;
  border-radius: 0;
  padding-top: env(safe-area-inset-top);
  padding-bottom: env(safe-area-inset-bottom);
`;

/** O diálogo curto, encostado embaixo, ao alcance do polegar. */
export const phoneSheet = css`
  width: 100%;
  max-width: none;
  max-height: 100%;
  overflow-y: auto;
  border-width: 1px 0 0;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  padding-bottom: calc(${({ theme }) => theme.spacing.lg} + env(safe-area-inset-bottom));
`;
