import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import type { ConversationIdentityMethod, ConversationIdentityView } from '../../../../domain/schema/conversation/conversation';
import { makeAskConversationIdentityUseCase } from '../../../../domain/usecases/conversations/ConversationUseCases';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useNotification } from '../../../../stores/useNotification';
import { useTenant } from '../../../../stores/useTenant';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';

export interface ConversationIdentityProps {
  threadId: string;
  /** Muda a cada mensagem: a confirmação chega por uma, e é aí que se pergunta de novo. */
  revision: string;
  canAsk: boolean;
}

export interface ConversationIdentityViewModel {
  /** `null`: ainda não se sabe, e a tela não afirma nada. */
  badge: { label: string; hint: string; verified: boolean } | null;
  offersAsk: boolean;
  asking: boolean;
  openAsk: () => void;
  closeAsk: () => void;
  options: { method: ConversationIdentityMethod; label: string; hint: string }[];
  ask: (method: ConversationIdentityMethod) => void;
  busy: boolean;
}

const OPTION_KEYS: Record<ConversationIdentityMethod, string> = { 'portal-link': 'identity.ask.link', code: 'identity.ask.code' };

export const useConversationIdentityViewModel = ({ threadId, revision, canAsk }: ConversationIdentityProps): ConversationIdentityViewModel => {
  const { conversationService } = useDI();
  const { currentTenant } = useTenant();
  const { notify } = useNotification();
  const t = useT('core.conversations');
  const label = useLabel();
  const { formatDate } = useLocaleFormat();
  const uc = useMemo(() => makeAskConversationIdentityUseCase(conversationService), [conversationService]);
  const tenantId = currentTenant?.id ?? '';

  const [identity, setIdentity] = useState<ConversationIdentityView | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // O pedido refeito depois de uma falha de rede é o mesmo: o servidor o reconhece e não manda dois.
  const requests = useRef<Partial<Record<ConversationIdentityMethod, string>>>({});

  useEffect(() => {
    if (!tenantId) return undefined;
    let current = true;
    uc.view(tenantId, threadId).then(
      (value) => { if (current) setIdentity(value); },
      // Sem resposta, nada é dito: "não confirmado" também é uma afirmação.
      () => { if (current) setIdentity(null); },
    );
    return () => { current = false; };
  }, [uc, tenantId, threadId, revision]);

  const ask = useCallback((method: ConversationIdentityMethod) => {
    requests.current[method] ??= crypto.randomUUID();
    setBusy(true);
    uc.ask(tenantId, threadId, requests.current[method], method).then((sent) => {
      requests.current[method] = undefined;
      notify(t(sent ? 'identity.ask.sent' : 'compose.not-delivered'), sent ? 'success' : 'error');
      setAsking(false);
    }, (failure: unknown) => {
      // A recusa tem resposta do servidor, e tentar depois é outro pedido.
      if (failure instanceof Error && failure.message.startsWith('@')) requests.current[method] = undefined;
      notify(label(failure instanceof Error ? failure.message : String(failure), errorParamsOf(failure)), 'error');
    }).finally(() => setBusy(false));
  }, [uc, tenantId, threadId, notify, t, label]);

  const verified = identity?.verified ?? null;
  const methods = identity?.methods ?? [];
  return {
    badge: identity && {
      label: verified ? t('identity.verified', { name: verified.name }) : t('identity.unverified'),
      hint: verified ? t('identity.verified.until', { name: verified.name, when: formatDate(new Date(verified.expiresAt)) }) : t('identity.unverified.hint'),
      verified: verified !== null,
    },
    offersAsk: canAsk && identity !== null && !verified && methods.length > 0,
    asking,
    openAsk: useCallback(() => setAsking(true), []),
    closeAsk: useCallback(() => setAsking(false), []),
    options: methods.map((method) => ({ method, label: t(OPTION_KEYS[method]), hint: t(`${OPTION_KEYS[method]}.hint`) })),
    ask,
    busy,
  };
};
