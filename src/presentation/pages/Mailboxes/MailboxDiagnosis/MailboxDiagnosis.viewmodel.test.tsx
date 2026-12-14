// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { MailboxDiagnosis, MailboxDiagnosisRequest, MailboxView } from '../../../../domain/schema/mailbox';

const translate = (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key);
const resolve = (value: string) => value;
const formatters = { formatDateTime: (value: unknown) => String(value) };

const DIAGNOSIS: MailboxDiagnosis = {
  days: 7,
  checkedAt: '2026-12-20T12:00:00.000Z',
  truncated: false,
  workflows: [{
    workflowId: 'notices',
    name: 'Receive notices',
    state: 'active',
    origin: { from: { source: 'setting', key: 'notices.allowedSenders' }, subject: { source: 'declaration', emptySetting: null } },
  }],
  messages: [
    {
      from: 'new-sender@court.example',
      fromName: '',
      subject: 'Intimação 3',
      date: '2026-12-08T10:00:00.000Z',
      verdicts: [{ workflowId: 'notices', outcome: 'refused', refusals: ['sender-not-allowed'] }],
    },
    {
      from: 'notices@court.example',
      fromName: 'Court',
      subject: 'Intimação 2',
      date: '2026-12-05T10:00:00.000Z',
      verdicts: [{ workflowId: 'notices', outcome: 'delivered', run: { workflowId: 'notices', executionId: 'e2', status: 'FAILED' } }],
    },
    {
      from: 'notices@court.example',
      fromName: '',
      subject: '',
      date: null,
      verdicts: [{ workflowId: 'notices', outcome: 'missed-by-earlier-filter' }],
    },
  ],
};

const requests: MailboxDiagnosisRequest[] = [];
const service = {
  diagnose: async (_tenantId: string, _id: string, request: MailboxDiagnosisRequest) => {
    requests.push(request);
    return DIAGNOSIS;
  },
};
const opened: string[] = [];
let canOpenRuns = true;

vi.mock('../../../shared/i18n/useT', () => ({
  useT: () => translate,
  useLabel: () => resolve,
  useLocaleFormat: () => formatters,
}));
vi.mock('../../../shared/settings/useSettingsCatalog', () => ({
  useSettingsSections: () => [{ key: 'notices', properties: [{ key: 'notices.allowedSenders', label: 'Allowed senders' }] }],
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => ({ mailboxService: service }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => canOpenRuns }) }));
// Estável, como o do provedor (`useCallback`): um `notify` novo a cada render refaria a busca sem fim.
const notification = { notify: () => {} };
vi.mock('../../../../stores/useNotification', () => ({ useNotification: () => notification }));
vi.mock('../../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: (key: string) => opened.push(key) }) }));

const { useMailboxDiagnosisViewModel } = await import('./MailboxDiagnosis.viewmodel');

const mailbox = { id: 'box-ana', name: 'Ana' } as MailboxView;

describe('Verificar caixa (#145)', () => {
  it('verifica ao abrir e diz, por mensagem, o que aconteceu — com a lista que recusou pelo rótulo da configuração', async () => {
    const { result } = renderHook(() => useMailboxDiagnosisViewModel(mailbox));
    await waitFor(() => expect(result.current.checked).toBe(true));
    expect(requests[0]).toEqual({});

    expect(result.current.workflows).toEqual([{
      key: 'notices',
      name: 'Receive notices',
      state: null,
      origins: [
        'mailbox.diagnosis.origin.from.setting {"setting":"Allowed senders"}',
        'mailbox.diagnosis.origin.subject.declaration',
      ],
    }]);
    expect(result.current.rows.map((row) => [row.sender, row.subject, row.outcomes[0].text, row.outcomes[0].tone])).toEqual([
      ['new-sender@court.example', 'Intimação 3', 'mailbox.diagnosis.outcome.refused {"reasons":"mailbox.diagnosis.refusal.sender-not-allowed"}', 'warn'],
      ['Court <notices@court.example>', 'Intimação 2', 'mailbox.diagnosis.outcome.delivered · executions.status.failed', 'bad'],
      ['notices@court.example', 'mailbox.diagnosis.no-subject', 'mailbox.diagnosis.outcome.missed-by-earlier-filter', 'warn'],
    ]);
    // Com uma automação só, o nome dela não se repete em cada linha.
    expect(result.current.rows[0].outcomes[0].workflow).toBeNull();
    expect(result.current.showRecover).toBe(true);
  });

  it('abre as execuções da automação só para quem pode vê-las', async () => {
    canOpenRuns = true;
    const { result } = renderHook(() => useMailboxDiagnosisViewModel(mailbox));
    await waitFor(() => expect(result.current.checked).toBe(true));
    expect(result.current.rows[1].outcomes[0].runsOf).toBe('notices');
    act(() => result.current.openRuns('notices'));
    expect(opened).toEqual(['view-workflow:notices::executions']);

    canOpenRuns = false;
    const hidden = renderHook(() => useMailboxDiagnosisViewModel(mailbox));
    await waitFor(() => expect(hidden.result.current.checked).toBe(true));
    expect(hidden.result.current.rows[1].outcomes[0].runsOf).toBeNull();
  });

  it('verificar de novo manda os termos e os dias digitados', async () => {
    const { result } = renderHook(() => useMailboxDiagnosisViewModel(mailbox));
    await waitFor(() => expect(result.current.checked).toBe(true));
    act(() => {
      result.current.setFrom('court.example');
      result.current.setDays('14');
    });
    await act(async () => { await result.current.run(); });
    expect(requests.at(-1)).toEqual({ from: 'court.example', subject: '', days: 14 });
  });
});
