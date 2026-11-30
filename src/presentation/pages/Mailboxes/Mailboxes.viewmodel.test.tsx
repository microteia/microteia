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
  list: async () => ({ mailboxes: [], forwardingAvailable: false }),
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
