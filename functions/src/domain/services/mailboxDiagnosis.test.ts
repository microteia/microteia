import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowExecutionStatus } from '../entities/Workflow';
import type { IMailReader, MailEnvelope, MailReadSession } from '../repositories/IMailReader';
import { MailReadError } from '../repositories/IMailReader';
import type { StoredMailbox } from '../repositories/IMailboxRepository';
import { EMPTY_MAILBOX_SETTINGS, MAILBOX_DIAGNOSIS_MAX_MESSAGES, MAILBOX_RECEIVED_PAGE_SIZE } from '../schema/mailbox';
import type { MailFilter, MailServerPrefilter } from '../schema/mailbox';
import { eventExecutionId } from '../usecases/RunWorkflowsForEventUseCase';
import { diagnoseMailbox, listReceived, subscriptionStatusesOf } from './mailboxDiagnosis';
import type { MailboxDiagnosisDeps } from './mailboxDiagnosis';
import { mailEventId, mailMessageKey } from './mailboxPolling';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 10));

const workflow = (id: string, mailFilter: MailFilter | null, extra: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id,
  tenantId: 't',
  name: id,
  eventName: 'mail.received',
  enabled: true,
  version: 1,
  condition: { kind: 'AlwaysTrue' },
  steps: [],
  mailFilter,
  subscribable: true,
  createdAt: NOW,
  updatedAt: NOW,
  ...extra,
});

// O exemplo da issue: a extensão declara o domínio do tribunal, e o escritório preencheu a lista dele só com
// o endereço antigo — que SUBSTITUI o do pacote.
const notices = workflow('notices', { from: ['@court.example'], fromSetting: 'allowedSenders', subject: ['intimação'] });
const SETTINGS = { allowedSenders: ['notices@court.example'] };

const mailbox = (extra: Partial<StoredMailbox> = {}): StoredMailbox => ({
  tenantId: 't',
  id: 'box-ana',
  ownerId: 'ana',
  settings: { ...EMPTY_MAILBOX_SETTINGS, name: 'Ana', subscriptions: ['notices'] },
  hasPassword: true,
  cursor: { uidValidity: 'v1', lastUid: 30 },
  readingSince: { uidValidity: 'v1', uid: 5, since: null, at: day(1).toISOString() },
  nextPollAt: NOW,
  health: { lastPolledAt: NOW.toISOString(), lastDeliveredAt: null, lastDelivered: 0, failure: null },
  inboundToken: null,
  forwardingConfirmation: null,
  inboundStats: {},
  ...extra,
});

const envelope = (uid: number, from: string, subject: string, date = day(10)): MailEnvelope => ({
  uid, messageId: `<m${uid}@court>`, from, fromName: '', subject, date, attachmentCount: 0,
});

interface Calls {
  listed: Array<{ prefilter: MailServerPrefilter; limit: number }>;
  fetched: number[];
  closed: boolean;
}

const session = (envelopes: MailEnvelope[], calls: Calls): MailReadSession => ({
  status: { uidValidity: 'v1', uidNext: 40 },
  listAfter: async () => { throw new Error('the check never reads after the cursor'); },
  listSince: async () => { throw new Error('the check never reads like the poll'); },
  listRecent: async (_since, prefilter, limit) => {
    calls.listed.push({ prefilter, limit });
    return [...envelopes].reverse().slice(0, limit);
  },
  fetch: async (uid) => {
    calls.fetched.push(uid);
    throw new Error('the check never downloads a body');
  },
  close: async () => { calls.closed = true; },
});

const keyOf = (uid: number) => mailMessageKey('box-ana', `<m${uid}@court>`, '');
const runOf = (uid: number, workflowId: string) => eventExecutionId(mailEventId(keyOf(uid), workflowId), workflowId);

const deps = (
  envelopes: MailEnvelope[],
  options: {
    calls?: Calls;
    workflows?: WorkflowDefinition[];
    delivered?: Record<number, string[]>;
    runs?: Record<string, WorkflowExecutionStatus>;
    deactivated?: string[];
    reader?: IMailReader;
  } = {},
): MailboxDiagnosisDeps => {
  const calls = options.calls ?? { listed: [], fetched: [], closed: false };
  const workflows = options.workflows ?? [notices];
  return {
    reader: options.reader ?? { open: async () => session(envelopes, calls) },
    password: async () => 'secret',
    workflows: async (_t, ids) => new Map(workflows.filter((one) => ids.includes(one.id)).map((one) => [one.id, one])),
    deactivatedPluginIds: async () => new Set(options.deactivated ?? []),
    officeValues: async () => SETTINGS,
    deliveredTo: async (_t, keys) => new Map(Object.entries(options.delivered ?? {})
      .map(([uid, ids]) => [keyOf(Number(uid)), ids] as [string, string[]])
      .filter(([key]) => keys.includes(key))),
    executionStatuses: async (_t, ids) => new Map(Object.entries(options.runs ?? {}).filter(([id]) => ids.includes(id))),
    now: () => NOW,
  };
};

describe('diagnoseMailbox', () => {
  it('o cenário da issue: mostra o que foi entregue, o que falhou e o remetente novo que a lista do escritório recusa', async () => {
    const calls: Calls = { listed: [], fetched: [], closed: false };
    const result = await diagnoseMailbox(mailbox(), { from: 'court.example', days: 14 }, deps([
      envelope(10, 'notices@court.example', 'Intimação – proc. 0001', day(2)),
      envelope(11, 'notices@court.example', 'Intimação – proc. 0002', day(5)),
      envelope(20, 'new-sender@court.example', 'Intimação – proc. 0003', day(8)),
      envelope(35, 'new-sender@court.example', 'Intimação – proc. 0014', day(20)),
    ], {
      calls,
      delivered: { 10: ['notices'], 11: ['notices'] },
      runs: { [runOf(10, 'notices')]: 'SUCCESS', [runOf(11, 'notices')]: 'FAILED' },
    }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const verdicts = result.diagnosis.messages.map((message) => [message.subject, message.verdicts[0]]);
    expect(verdicts).toEqual([
      ['Intimação – proc. 0014', { workflowId: 'notices', outcome: 'refused', refusals: ['sender-not-allowed'] }],
      ['Intimação – proc. 0003', { workflowId: 'notices', outcome: 'refused', refusals: ['sender-not-allowed'] }],
      ['Intimação – proc. 0002', { workflowId: 'notices', outcome: 'delivered', run: { workflowId: 'notices', executionId: runOf(11, 'notices'), status: 'FAILED' } }],
      ['Intimação – proc. 0001', { workflowId: 'notices', outcome: 'delivered', run: { workflowId: 'notices', executionId: runOf(10, 'notices'), status: 'SUCCESS' } }],
    ]);
    // A lista que recusou é a do escritório, não a do pacote — é o que diz a quem corrigir.
    expect(result.diagnosis.workflows).toEqual([{
      workflowId: 'notices',
      name: 'notices',
      state: 'active',
      origin: { from: { source: 'setting', key: 'allowedSenders' }, subject: { source: 'declaration', emptySetting: null } },
    }]);
    expect(result.diagnosis.days).toBe(14);
  });

  it('busca pelo termo da PESSOA, nunca pelo pré-filtro das automações — que esconderia o remetente recusado', async () => {
    const calls: Calls = { listed: [], fetched: [], closed: false };
    await diagnoseMailbox(mailbox(), { from: 'court.example' }, deps([], { calls }));
    expect(calls.listed[0].prefilter).toEqual({ kind: 'from', terms: ['court.example'] });

    const all: Calls = { listed: [], fetched: [], closed: false };
    await diagnoseMailbox(mailbox(), {}, deps([], { calls: all }));
    expect(all.listed[0].prefilter).toEqual({ kind: 'all' });
  });

  it('só lê cabeçalhos: não baixa corpo, não lê depois do ponto como a leitura, e fecha a sessão', async () => {
    const calls: Calls = { listed: [], fetched: [], closed: false };
    const result = await diagnoseMailbox(mailbox(), {}, deps([envelope(20, 'new-sender@court.example', 'Intimação')], { calls }));
    expect(result.ok).toBe(true);
    expect(calls.fetched).toEqual([]);
    expect(calls.closed).toBe(true);
  });

  it('as dependências não oferecem como gravar, entregar ou mover o ponto', () => {
    const offered = Object.keys(deps([]));
    for (const forbidden of ['deliver', 'claim', 'release', 'save', 'storeRaw', 'recordInbound']) expect(offered).not.toContain(forbidden);
  });

  it('distingue ainda-não-lida, já-recebida, anterior à leitura e perdida por um filtro de antes', async () => {
    const other = workflow('other', null);
    const box = mailbox({ settings: { ...mailbox().settings, subscriptions: ['notices', 'other'] } });
    const result = await diagnoseMailbox(box, {}, deps([
      envelope(3, 'notices@court.example', 'Intimação antiga', day(1)),
      envelope(12, 'notices@court.example', 'Intimação entregue só à outra', day(6)),
      envelope(25, 'notices@court.example', 'Intimação lida com outra lista', day(9)),
      envelope(36, 'notices@court.example', 'Intimação de agora', day(20)),
    ], { workflows: [notices, other], delivered: { 12: ['other'] } }));
    if (!result.ok) throw new Error(result.error);
    const outcome = (subject: string) => result.diagnosis.messages.find((message) => message.subject === subject)?.verdicts[0].outcome;
    expect(outcome('Intimação de agora')).toBe('not-read-yet');
    expect(outcome('Intimação entregue só à outra')).toBe('already-received');
    expect(outcome('Intimação antiga')).toBe('before-reading-started');
    expect(outcome('Intimação lida com outra lista')).toBe('missed-by-earlier-filter');
  });

  it('a leitura que começou por janela de dias julga pela data', async () => {
    const box = mailbox({ readingSince: { uidValidity: 'v1', uid: null, since: day(5).toISOString(), at: day(8).toISOString() } });
    const result = await diagnoseMailbox(box, {}, deps([
      envelope(2, 'notices@court.example', 'Intimação antes da janela', day(3)),
      envelope(8, 'notices@court.example', 'Intimação na janela', day(6)),
    ]));
    if (!result.ok) throw new Error(result.error);
    expect(result.diagnosis.messages.map((message) => message.verdicts[0].outcome)).toEqual(['missed-by-earlier-filter', 'before-reading-started']);
  });

  it('automação desligada, apagada ou de extensão desativada não recebe — e o entregue sem execução fica sem status', async () => {
    const off = workflow('off', null, { enabled: false });
    const ext = workflow('ext', null, { ownerPluginIds: ['com.acme.notices'] });
    const box = mailbox({ settings: { ...mailbox().settings, subscriptions: ['off', 'gone', 'ext'] } });
    const result = await diagnoseMailbox(box, {}, deps([envelope(20, 'a@b.com', 'x')], {
      workflows: [off, ext],
      deactivated: ['com.acme.notices'],
      delivered: { 20: ['ext'] },
    }));
    if (!result.ok) throw new Error(result.error);
    expect(result.diagnosis.workflows.map((one) => [one.workflowId, one.state])).toEqual([['off', 'off'], ['gone', 'missing'], ['ext', 'extension-inactive']]);
    expect(result.diagnosis.messages[0].verdicts).toEqual([
      { workflowId: 'off', outcome: 'subscription-inactive' },
      { workflowId: 'gone', outcome: 'subscription-inactive' },
      { workflowId: 'ext', outcome: 'delivered', run: { workflowId: 'ext', executionId: runOf(20, 'ext'), status: null } },
    ]);
  });

  it('tem teto de mensagens e de dias, e avisa quando havia mais', async () => {
    const many = Array.from({ length: MAILBOX_DIAGNOSIS_MAX_MESSAGES + 5 }, (_, i) => envelope(i + 1, 'a@b.com', `m${i}`));
    const result = await diagnoseMailbox(mailbox(), { days: 400 }, deps(many));
    if (!result.ok) throw new Error(result.error);
    expect(result.diagnosis.messages).toHaveLength(MAILBOX_DIAGNOSIS_MAX_MESSAGES);
    expect(result.diagnosis.truncated).toBe(true);
    expect(result.diagnosis.days).toBe(30);
  });

  it('caixa de encaminhamento não se verifica; sem senha ou com falha de conexão, diz por quê', async () => {
    expect(await diagnoseMailbox(mailbox({ settings: { ...mailbox().settings, source: 'forward' } }), {}, deps([])))
      .toEqual({ ok: false, error: '@core.automation/mailbox.diagnosis.not-imap' });
    expect(await diagnoseMailbox(mailbox(), {}, { ...deps([]), password: async () => null }))
      .toMatchObject({ ok: false, error: '@core.automation/mailbox.failure.auth' });
    const refused = deps([], { reader: { open: async () => { throw new MailReadError('auth', 'bad password'); } } });
    expect(await diagnoseMailbox(mailbox(), {}, refused)).toMatchObject({ ok: false, error: '@core.automation/mailbox.failure.auth' });
  });
});

describe('subscriptionStatusesOf', () => {
  it('na caixa de um membro, a automação que deixou de ser assinável não recebe', () => {
    const closed = workflow('notices', null, { subscribable: false });
    expect(subscriptionStatusesOf(mailbox(), new Map([['notices', closed]]), new Set())).toEqual([
      { workflowId: 'notices', name: 'notices', state: 'not-subscribable' },
    ]);
    expect(subscriptionStatusesOf(mailbox({ ownerId: null }), new Map([['notices', closed]]), new Set())[0].state).toBe('active');
  });
});

describe('listReceived', () => {
  const delivered = (n: number, workflowIds = ['notices']) => ({
    key: keyOf(n), from: 'notices@court.example', subject: `Intimação ${n}`, date: null, receivedAt: day(n % 28 + 1), workflowIds,
  });

  it('lista o entregue com a execução de cada automação — a que falhou aparece entregue e falhou', async () => {
    const asked: Array<{ limit: number; afterKey: string | null }> = [];
    const page = await listReceived(mailbox(), null, {
      listDelivered: async (_t, _box, limit, afterKey) => { asked.push({ limit, afterKey }); return [delivered(1), delivered(2, ['notices', 'gone'])]; },
      workflows: async () => new Map([['notices', notices]]),
      executionStatuses: async () => new Map([[runOf(1, 'notices'), 'SUCCESS' as const], [runOf(2, 'notices'), 'FAILED' as const]]),
    });
    expect(asked).toEqual([{ limit: MAILBOX_RECEIVED_PAGE_SIZE + 1, afterKey: null }]);
    expect(page.nextCursor).toBeNull();
    expect(page.lines.map((line) => line.deliveries)).toEqual([
      [{ workflowId: 'notices', name: 'notices', run: { executionId: runOf(1, 'notices'), status: 'SUCCESS' } }],
      [
        { workflowId: 'notices', name: 'notices', run: { executionId: runOf(2, 'notices'), status: 'FAILED' } },
        { workflowId: 'gone', name: '', run: { executionId: runOf(2, 'gone'), status: null } },
      ],
    ]);
  });

  it('pagina pela chave da última linha', async () => {
    const many = Array.from({ length: MAILBOX_RECEIVED_PAGE_SIZE + 1 }, (_, i) => delivered(i + 1));
    const page = await listReceived(mailbox(), 'previous', {
      listDelivered: async () => many,
      workflows: async () => new Map(),
      executionStatuses: async () => new Map(),
    });
    expect(page.lines).toHaveLength(MAILBOX_RECEIVED_PAGE_SIZE);
    expect(page.nextCursor).toBe(keyOf(MAILBOX_RECEIVED_PAGE_SIZE));
  });
});
