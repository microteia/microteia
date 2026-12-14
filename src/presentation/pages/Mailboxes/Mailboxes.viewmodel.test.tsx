// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { MAIL_RECEIVED_EVENT } from '../../../domain/schema/mailbox';

// O nome de uma automação de extensão é REFERÊNCIA ao catálogo dela; o que o escritório digitou passa intacto.
const CATALOG: Record<string, string> = { '@x.example/flow.receive': 'Receive invoices' };
const resolve = (value: string | null | undefined) => (value ? CATALOG[value] ?? value : '');
const translateKey = (key: string) => key;
const formatters = { formatDateTime: (value: unknown) => String(value) };

const workflows = [
  { id: 'wf-ext', name: '@x.example/flow.receive', eventName: MAIL_RECEIVED_EVENT, enabled: true, subscribable: true },
  { id: 'wf-own', name: 'Triagem do escritório', eventName: MAIL_RECEIVED_EVENT, enabled: true, subscribable: true },
];
const service = {
  list: async (): Promise<{ mailboxes: unknown[]; forwardingAvailable: boolean }> => ({ mailboxes: [], forwardingAvailable: false }),
  save: async () => 'id',
  remove: async () => {},
  test: async () => {},
};

vi.mock('../../shared/i18n/useT', () => ({
  useT: () => translateKey,
  useLabel: () => resolve,
  useLocaleFormat: () => formatters,
}));
vi.mock('../../../infrastructure/di/useDI', () => ({ useDI: () => ({ mailboxService: service }) }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => true }) }));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => ({ notify: () => {} }) }));
vi.mock('../../../stores/useWorkflowStore', () => ({ useWorkflowStore: () => ({ workflows }) }));

const { useMailboxesViewModel } = await import('./Mailboxes.viewmodel');

describe('Caixas de e-mail — o seletor das automações que recebem os e-mails (#85)', () => {
  it('o nome declarado como referência sai traduzido, e o digitado pelo escritório passa intacto', async () => {
    const { result } = renderHook(() => useMailboxesViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.subscriptionOptions.map((option) => option.label)).toEqual([
      'Receive invoices',
      'Triagem do escritório',
    ]);
  });
});

const box = (id: string, ownerId: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  ownerId,
  ownerName: ownerId,
  source: 'imap',
  imap: { host: 'imap.example', port: 993, secure: true, username: id, folder: 'INBOX' },
  pollEveryMinutes: 15,
  backfillDays: 0,
  subscriptions: ['wf-ext', 'wf-own'],
  subscriptionStates: [
    { workflowId: 'wf-ext', name: '@x.example/flow.receive', state: 'active' },
    { workflowId: 'wf-own', name: 'Triagem do escritório', state: 'off' },
  ],
  enabled: true,
  hasPassword: true,
  nextPollAt: null,
  health: { lastPolledAt: null, lastDeliveredAt: null, lastDelivered: 0, failure: null },
  address: null,
  forwardingConfirmation: null,
  forwardingRule: null,
  ...extra,
});

describe('Caixas de e-mail — verificar a caixa e o estado das assinaturas (#145)', () => {
  it('abre o que a própria caixa e a do escritório receberam — a de encaminhamento também —, nunca a de outro membro', async () => {
    service.list = async () => ({
      mailboxes: [box('mine', 'u1'), box('office', null), box('colleague', 'u2'), box('forwarded', 'u1', { source: 'forward' })],
      forwardingAvailable: true,
    });
    const { result } = renderHook(() => useMailboxesViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const cards = result.current.sections.flatMap((section) => section.cards);
    const canInspect = Object.fromEntries(cards.map((card) => [card.mailbox.id, card.canInspect]));
    expect(canInspect).toEqual({ mine: true, forwarded: true, office: true, colleague: false });
  });

  it('a automação que não está recebendo aparece com o estado, pelo nome que veio do servidor', async () => {
    service.list = async () => ({ mailboxes: [box('mine', 'u1')], forwardingAvailable: false });
    const { result } = renderHook(() => useMailboxesViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sections[0].cards[0].subscriptions).toBe('Receive invoices, mailbox.subscription.with-state');
  });

  it('a caixa de encaminhamento mostra só as contagens dos últimos dias; a de IMAP, nenhuma', async () => {
    service.list = async () => ({
      mailboxes: [
        box('forwarded', 'u1', {
          source: 'forward',
          inboundStats: [
            { day: '2026-12-20', counts: { delivered: 1, 'subject-not-matched': 10 } },
            { day: '2026-12-19', counts: { 'sender-not-allowed': 2 } },
          ],
        }),
        box('imap', 'u1', { inboundStats: [{ day: '2026-12-20', counts: { delivered: 3 } }] }),
      ],
      forwardingAvailable: true,
    });
    const { result } = renderHook(() => useMailboxesViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const [forwarded, imap] = result.current.sections[0].cards;
    expect(forwarded.inbound).toEqual({ summary: 'mailbox.inbound.summary', ignored: 'mailbox.inbound.ignored', mostlyIgnored: true });
    expect(imap.inbound).toBeNull();
  });
});
