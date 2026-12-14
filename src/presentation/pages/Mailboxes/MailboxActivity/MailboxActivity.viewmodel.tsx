import { useMemo, useState } from 'react';
import { isPolledMailbox } from '../../../../domain/schema/mailbox';
import type { MailboxView } from '../../../../domain/schema/mailbox';
import { useT } from '../../../shared/i18n/useT';

export type MailboxActivityTab = 'received' | 'check';

export interface MailboxActivityViewModel {
  title: string;
  tabs: Array<{ key: MailboxActivityTab; label: string }>;
  active: MailboxActivityTab;
  setActive: (tab: MailboxActivityTab) => void;
}

/**
 * As duas perguntas sobre o que chegou numa caixa (#145): o que ela ENTREGOU ("Recebidos", das marcas que a
 * entrega já guarda) e por que algo não chegou ("Verificar caixa", que lê o IMAP na hora). A verificação só
 * existe na caixa lida por IMAP: a encaminhada não fica em lugar nenhum que se possa consultar depois. Cada
 * aba só monta quando aberta — abrir "Recebidos" não abre conexão com o servidor de e-mail.
 */
export const useMailboxActivityViewModel = (mailbox: MailboxView): MailboxActivityViewModel => {
  const t = useT('core.automation');
  const [active, setActive] = useState<MailboxActivityTab>('received');
  const polled = isPolledMailbox(mailbox.source);

  const tabs = useMemo(() => [
    { key: 'received' as const, label: t('mailbox.activity.tab.received') },
    ...(polled ? [{ key: 'check' as const, label: t('mailbox.activity.tab.check') }] : []),
  ], [t, polled]);

  return {
    title: t('mailbox.activity.title', { name: mailbox.name }),
    tabs,
    active,
    setActive,
  };
};
