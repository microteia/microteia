// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { MailboxReceivedPage, MailboxView } from '../../../../domain/schema/mailbox';

const translate = (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key);
const resolve = (value: string) => value;
const formatters = { formatDateTime: (value: unknown) => String(value) };

const line = (key: string, status: string | null, name = 'Receive notices') => ({
  key,
  from: 'notices@court.example',
  subject: `Notice ${key}`,
  date: null,
  receivedAt: '2026-12-20T10:00:00.000Z',
  deliveries: [{ workflowId: 'notices', name, run: { executionId: `run-${key}`, status } }],
});

const pages: Record<string, MailboxReceivedPage> = {
  first: { lines: [line('a', 'SUCCESS'), line('b', 'FAILED')], nextCursor: 'b' },
  b: { lines: [line('c', null, '')], nextCursor: null },
};
const asked: Array<string | null> = [];
const service = {
  received: async (_tenantId: string, _id: string, cursor: string | null) => {
    asked.push(cursor);
    return pages[cursor ?? 'first'];
  },
};
let canOpenRuns = true;

vi.mock('../../../shared/i18n/useT', () => ({
  useT: () => translate,
  useLabel: () => resolve,
  useLocaleFormat: () => formatters,
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => ({ mailboxService: service }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => canOpenRuns }) }));
// Estável, como o do provedor (`useCallback`): um `notify` novo a cada render refaria a busca sem fim.
const notification = { notify: () => {} };
vi.mock('../../../../stores/useNotification', () => ({ useNotification: () => notification }));
vi.mock('../../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: () => {} }) }));

const { useMailboxReceivedViewModel } = await import('./MailboxReceived.viewmodel');

const mailbox = { id: 'box', name: 'Office', source: 'forward' } as MailboxView;

describe('Recebidos (#145)', () => {
  it('lista o entregue com a execução de cada automação, e a que falhou aparece como falha', async () => {
    const { result } = renderHook(() => useMailboxReceivedViewModel(mailbox));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.rows.map((row) => [row.subject, row.deliveries[0].status, row.deliveries[0].tone])).toEqual([
      ['Notice a', 'executions.status.success', 'ok'],
      ['Notice b', 'executions.status.failed', 'bad'],
    ]);
    expect(result.current.hasMore).toBe(true);
  });

  it('carrega a página seguinte pela chave da última, e a execução que não existe fica "não executada"', async () => {
    const { result } = renderHook(() => useMailboxReceivedViewModel(mailbox));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.loadMore(); });
    expect(asked.slice(-2)).toEqual([null, 'b']);
    const last = result.current.rows[2].deliveries[0];
    expect([last.workflow, last.status, last.runsOf]).toEqual(['mailbox.subscription.unknown', 'mailbox.diagnosis.run.none', null]);
    expect(result.current.hasMore).toBe(false);
  });

  it('sem automation.manage, não oferece abrir as execuções', async () => {
    canOpenRuns = false;
    const { result } = renderHook(() => useMailboxReceivedViewModel(mailbox));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.rows[0].deliveries[0].runsOf).toBeNull();
    canOpenRuns = true;
  });
});
