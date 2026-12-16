/** O corte do Android entre telefone e tablet (`sw600dp`), medido no lado menor: vale deitado também. */
const PHONE_MAX_SIDE = 600;

/**
 * Este aparelho é um TELEFONE. Pela tela, e não pela janela: a do computador estreitada continua sendo
 * um computador, e o telefone deitado continua sendo um telefone.
 */
export const isPhone = (): boolean =>
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(pointer: coarse)').matches
  && Math.min(window.screen.width, window.screen.height) < PHONE_MAX_SIDE;
