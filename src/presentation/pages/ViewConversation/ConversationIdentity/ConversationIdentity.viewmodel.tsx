import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import type { ConversationIdentityMethod, ConversationIdentityView, ConversationRecord } from '../../../../domain/schema/conversation/conversation';
import { PERMISSION_PORTAL_MANAGE } from '../../../../domain/schema/access';
import { makeAskConversationIdentityUseCase } from '../../../../domain/usecases/conversations/ConversationUseCases';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useAuthorization } from '../../../../stores/useAuthorization';
import { useNotification } from '../../../../stores/useNotification';
import { useTenant } from '../../../../stores/useTenant';
import { useLabel, useLocaleFormat, useT } from '../../../shared/i18n/useT';

export interface ConversationIdentityProps {
  threadId: string;
  /** Muda a cada mensagem: a confirmação chega por uma, e é aí que se pergunta de novo. */
  revision: string;
  canAsk: boolean;
}

export interface ConversationIdentityRecord {
  id: string;
  title: string;
  hint: string;
  invite: (() => void) | null;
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
  /** Os cadastros com o número, para quem pode convidar. `null`: nada a mostrar. */
  records: { message: string | null; items: ConversationIdentityRecord[] } | null;
  busy: boolean;
}

type RecordsState = 'loading' | 'failed' | ConversationRecord[] | null;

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
  const mayInvite = useAuthorization().can(PERMISSION_PORTAL_MANAGE);

  const [identity, setIdentity] = useState<ConversationIdentityView | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // O pedido refeito depois de uma falha de rede é o mesmo: o servidor o reconhece e não manda dois.
  const requests = useRef<Record<string, string | undefined>>({});
  const [found, setFound] = useState<RecordsState>(null);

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

  const openAsk = useCallback(() => {
    setAsking(true);
    if (!mayInvite) return;
    setFound('loading');
    uc.records(tenantId, threadId).then(setFound, () => setFound('failed'));
  }, [mayInvite, uc, tenantId, threadId]);

  const request = useCallback((key: string, done: string, run: (requestId: string) => Promise<boolean>) => {
    const requestId = requests.current[key] ??= crypto.randomUUID();
    setBusy(true);
    run(requestId).then((sent) => {
      requests.current[key] = undefined;
      notify(sent ? done : t('compose.not-delivered'), sent ? 'success' : 'error');
      setAsking(false);
    }, (failure: unknown) => {
      // A recusa tem resposta do servidor, e tentar depois é outro pedido.
      if (failure instanceof Error && failure.message.startsWith('@')) requests.current[key] = undefined;
      notify(label(failure instanceof Error ? failure.message : String(failure), errorParamsOf(failure)), 'error');
    }).finally(() => setBusy(false));
  }, [notify, t, label]);

  const ask = useCallback((method: ConversationIdentityMethod) => {
    request(method, t('identity.ask.sent'), (requestId) => uc.ask(tenantId, threadId, requestId, method));
  }, [request, t, uc, tenantId, threadId]);

  const invite = useCallback((record: ConversationRecord) => {
    request(`${record.collection}/${record.recordId}`, t('identity.invite.sent'), (requestId) => uc.inviteAndAsk(tenantId, threadId, requestId, record));
  }, [request, t, uc, tenantId, threadId]);

  const records = useMemo((): ConversationIdentityViewModel['records'] => {
    if (found === null) return null;
    if (found === 'loading') return { message: t('identity.records.loading'), items: [] };
    if (found === 'failed') return { message: t('identity.records.failed'), items: [] };
    return {
      message: found.length === 0 ? t('identity.records.none') : null,
      items: found.map((record) => ({
        id: `${record.collection}/${record.recordId}`,
        title: [record.title, label(record.screen)].filter(Boolean).join(' · '),
        hint: t(`identity.records.${record.access}`, { email: record.email ?? '' }),
        invite: record.access === 'invitable' ? () => invite(record) : null,
      })),
    };
  }, [found, t, label, invite]);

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
    openAsk,
    closeAsk: useCallback(() => setAsking(false), []),
    options: methods.map((method) => ({ method, label: t(OPTION_KEYS[method]), hint: t(`${OPTION_KEYS[method]}.hint`) })),
    ask,
    records,
    busy,
  };
};
