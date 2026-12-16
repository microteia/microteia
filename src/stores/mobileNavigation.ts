/**
 * O que o celular guarda em cada entrada do HISTÓRICO do navegador. Fica lá, e não num store, porque é o
 * histórico que o botão voltar percorre: cada entrada diz sozinha o que estava aberto quando ela nasceu.
 */
export interface MobileHistoryState {
  /**
   * As abas que seguem montadas (e escondidas) por baixo da atual, da mais antiga para ela. É o que
   * devolve a lista com o filtro e a rolagem de antes, sem ler os registros outra vez.
   */
  stack: string[];
  /** Quantas telas o app abriu até aqui. Zero = a pessoa chegou por um link, e voltar sairia do app. */
  depth: number;
}

/** Quatro telas cobrem lista → registro → referência → outra; mais que isso é memória do aparelho à toa. */
export const MOBILE_STACK_LIMIT = 4;

export const readMobileHistory = (state: unknown): MobileHistoryState => {
  const raw = typeof state === 'object' && state !== null ? (state as Partial<MobileHistoryState>) : {};
  return {
    stack: Array.isArray(raw.stack) ? raw.stack.filter((key): key is string => typeof key === 'string' && key !== '') : [],
    depth: typeof raw.depth === 'number' && raw.depth > 0 ? Math.floor(raw.depth) : 0,
  };
};

/** A pilha depois de abrir `key`: a aba que já estava nela sobe para o topo em vez de repetir. */
export const pushMobileTab = (stack: readonly string[], key: string): string[] =>
  [...stack.filter((existing) => existing !== key), key].slice(-MOBILE_STACK_LIMIT);

/** A pilha com a aba atual trocada pela canônica dela (`record:` → a aba da tela). */
export const replaceMobileTab = (stack: readonly string[], from: string, to: string): string[] =>
  pushMobileTab(stack.filter((existing) => existing !== from), to);
