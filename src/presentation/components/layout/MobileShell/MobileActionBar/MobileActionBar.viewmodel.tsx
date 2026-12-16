import { useCallback, useMemo, useState } from 'react';
import type { ScreenActionButton, ScreenActions } from '../../../../shared/entityScreen/useScreenActions';

/** Duas cabem lado a lado com o nome escrito a 360 px; da terceira em diante, só numa lista. */
const VISIBLE_ACTIONS = 2;

export interface MobileActionBarViewModel {
  visible: ScreenActionButton[];
  rest: ScreenActionButton[];
  isListOpen: boolean;
  openList: () => void;
  closeList: () => void;
  runFromList: (button: ScreenActionButton) => void;
}

export const useMobileActionBarViewModel = ({ buttons }: ScreenActions): MobileActionBarViewModel => {
  const [isListOpen, setIsListOpen] = useState(false);
  const openList = useCallback(() => setIsListOpen(true), []);
  const closeList = useCallback(() => setIsListOpen(false), []);
  const runFromList = useCallback((button: ScreenActionButton) => {
    setIsListOpen(false);
    button.onClick();
  }, []);
  const visible = useMemo(() => buttons.slice(0, VISIBLE_ACTIONS), [buttons]);
  const rest = useMemo(() => buttons.slice(VISIBLE_ACTIONS), [buttons]);
  // A última ação da lista pode sumir (`hiddenWhen`) com ela aberta: sem isso ficaria uma folha vazia.
  return { visible, rest, isListOpen: isListOpen && rest.length > 0, openList, closeList, runFromList };
};
