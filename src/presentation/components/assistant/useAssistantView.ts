import { useCallback, useMemo, useState } from 'react';
import { useScreenDefinitions } from '../../../stores/useScreenDefinitions';
import { useWorkspace } from '../../../stores/useWorkspace';
import { useAuthorization } from '../../../stores/useAuthorization';
import { screenDataCollection, screenReadPermission } from '../../../domain/services/screenDataCollection';
import type { AssistantOpenView } from '../../../domain/schema/assistant/assistantConversation';
import { openTabScreen } from '../../shared/openTabScreen';
import { useLabel } from '../../shared/i18n/useT';
import { contextLabel } from './assistantItems';

export interface AssistantViewContext {
  /** O que vai junto da próxima pergunta, ou `null`: nada aberto, ou a pessoa tirou. */
  view: AssistantOpenView | null;
  /** O nome do que está aberto, para a pessoa saber o que o assistente vai saber. */
  label: string;
  dismiss: () => void;
}

/**
 * A tela que acompanha a pergunta (#160). No computador é a aba ativa; no celular o assistente cobre a
 * tela, e a aberta é a de cima da pilha. Tirar vale para AQUELA tela: abrir outra volta a oferecer.
 *
 * O servidor confere tudo de novo — daqui sai só a intenção.
 */
export const useAssistantView = (): AssistantViewContext => {
  const { panels, activePanelId, tabTitleOverrides } = useWorkspace();
  const { dynamicScreens } = useScreenDefinitions();
  const { can } = useAuthorization();
  const label = useLabel();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const panel = panels[activePanelId];
  const tabKey = panel ? panel.activeTabKey ?? panel.tabKeys[panel.tabKeys.length - 1] ?? null : null;

  const open = useMemo(() => {
    const found = tabKey ? openTabScreen(tabKey, dynamicScreens) : null;
    return found && can(screenReadPermission(found.screen)) ? found : null;
  }, [tabKey, dynamicScreens, can]);

  const view = useMemo<AssistantOpenView | null>(() => {
    if (!open || tabKey === dismissedKey) return null;
    const collection = screenDataCollection(open.screen);
    return open.recordId ? { collection, recordId: open.recordId } : { collection };
  }, [open, tabKey, dismissedKey]);

  const title = open?.recordId && tabKey ? tabTitleOverrides[tabKey] : undefined;
  return {
    view,
    label: open
      ? contextLabel({ screen: label(open.recordId ? open.screen.titleSingular : open.screen.titlePlural), title })
      : '',
    dismiss: useCallback(() => setDismissedKey(tabKey), [tabKey]),
  };
};
