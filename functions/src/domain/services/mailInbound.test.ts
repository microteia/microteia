import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../entities/Workflow';
import type { ParsedMail } from '../repositories/IMailReader';
import type { MailDelivery, MailboxRef, StoredMailbox } from '../repositories/IMailboxRepository';
import { EMPTY_MAILBOX_SETTINGS } from '../schema/mailbox';
import type { ForwardingConfirmation, MailboxHealth } from '../schema/mailbox';
import { inboundSignatureIssue, receiveInboundMail } from './mailInbound';
import type { ReceiveInboundDeps } from './mailInbound';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const SECRET = 'segredo-da-instalacao';
const TOKEN = 'abcdefghijklmnopqrstuvwx';
const DOMAIN = 'in.example.com';
const RECIPIENT = `${TOKEN}@${DOMAIN}`;

const sign = (timestamp: string, recipient: string, body: Buffer, secret = SECRET): string =>
  createHmac('sha256', secret).update(`${timestamp}.${recipient}.`).update(body).digest('hex');

describe('inboundSignatureIssue', () => {
  const body = Buffer.from('From: a@b.com\r\n\r\nolá');
  const now = Math.floor(NOW.getTime() / 1000);
  const ts = String(now);

  it('aceita a assinatura certa, com ou sem o prefixo sha256=', () => {
    expect(inboundSignatureIssue(SECRET, { timestamp: ts, recipient: RECIPIENT, signature: sign(ts, RECIPIENT, body) }, body, now)).toBeNull();
    expect(inboundSignatureIssue(SECRET, { timestamp: ts, recipient: RECIPIENT, signature: `sha256=${sign(ts, RECIPIENT, body)}` }, body, now)).toBeNull();
  });

  it('recusa a assinatura feita para outro destinatário — a cópia não troca de caixa', () => {
    const other = `zyxwvutsrqponmlkjihgfedc@${DOMAIN}`;
    expect(inboundSignatureIssue(SECRET, { timestamp: ts, recipient: other, signature: sign(ts, RECIPIENT, body) }, body, now)).toBe('invalid');
  });

  it('recusa segredo errado, corpo alterado, data velha e cabeçalho faltando', () => {
    expect(inboundSignatureIssue(SECRET, { timestamp: ts, recipient: RECIPIENT, signature: sign(ts, RECIPIENT, body, 'outro') }, body, now)).toBe('invalid');
    expect(inboundSignatureIssue(SECRET, { timestamp: ts, recipient: RECIPIENT, signature: sign(ts, RECIPIENT, body) }, Buffer.from('x'), now)).toBe('invalid');
    const old = String(now - 3600);
    expect(inboundSignatureIssue(SECRET, { timestamp: old, recipient: RECIPIENT, signature: sign(old, RECIPIENT, body) }, body, now)).toBe('stale');
    expect(inboundSignatureIssue(SECRET, { timestamp: ts, recipient: RECIPIENT, signature: '' }, body, now)).toBe('missing');
  });
});

const workflow = (id: string, from: string[]): WorkflowDefinition => ({
  id, tenantId: 't', name: id, eventName: 'mail.received', enabled: true, version: 1,
  condition: { kind: 'AlwaysTrue' }, steps: [], mailFilter: { from }, subscribable: true, createdAt: NOW, updatedAt: NOW,
});

const forwardBox = (extra: Partial<StoredMailbox> = {}): StoredMailbox => ({
  tenantId: 't',
  id: 'box',
  ownerId: 'u1',
  settings: { ...EMPTY_MAILBOX_SETTINGS, name: 'Encaminhada', source: 'forward', subscriptions: ['court'] },
  hasPassword: false,
  cursor: null,
  readingSince: null,
  nextPollAt: null,
  health: { lastPolledAt: null, lastDeliveredAt: null, lastDelivered: 0, failure: null },
  inboundToken: TOKEN,
  forwardingConfirmation: null,
  inboundStats: {},
  ...extra,
});

const mail = (from: string, subject: string, text = ''): ParsedMail => ({
  messageId: '<m1@x>', from, fromName: '', to: ['pessoa@gmail.com'], cc: [], replyTo: '', subject,
  date: NOW, text, html: '', attachments: [],
});

interface Recorded {
  ref: MailboxRef;
  update: {
    health?: MailboxHealth;
    forwardingConfirmation?: ForwardingConfirmation | null;
    count?: { day: string; outcome: string; dropDays: string[] };
  };
}

const deps = (box: StoredMailbox | null, parsed: ParsedMail, delivered: MailDelivery[] = [], recorded: Recorded[] = []): ReceiveInboundDeps => ({
  findByInboundToken: async (token) => (token === TOKEN && box ? { tenantId: 't', id: box.id } : null),
  getMailbox: async () => box,
  mailWorkflows: async () => [workflow('court', ['*.jus.br'])],
  deliver: async (_tenantId, delivery) => { delivered.push(delivery); return 'delivered'; },
  recordInbound: async (ref, update) => { recorded.push({ ref, update }); },
  parse: async () => parsed,
  now: () => NOW,
});

describe('receiveInboundMail', () => {
  it('entrega à automação assinada que quer a mensagem, e registra a chegada', async () => {
    const delivered: MailDelivery[] = [];
    const recorded: Recorded[] = [];
    const outcome = await receiveInboundMail(
      { addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') },
      deps(forwardBox(), mail('a@tjba.jus.br', 'Intimação'), delivered, recorded),
    );
    expect(outcome).toBe('delivered');
    expect(delivered[0].events.map((event) => event.target)).toEqual(['court']);
    expect(delivered[0].record.source).toEqual({ kind: 'forward', recipient: RECIPIENT });
    expect(recorded[0].update.health?.lastDelivered).toBe(1);
    expect(recorded[0].update.forwardingConfirmation).toBeNull();
    expect(recorded[0].update.count).toEqual({ day: NOW.toISOString().slice(0, 10), outcome: 'delivered', dropDays: [] });
  });

  it('conta o desfecho do ignorado pelo motivo — e só o desfecho, sem nada da mensagem (#145)', async () => {
    const recorded: Recorded[] = [];
    const old = new Date(NOW.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const recent = new Date(NOW.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const box = forwardBox({ inboundStats: { [old]: { delivered: 3 }, [recent]: { delivered: 1 } } });
    await receiveInboundMail(
      { addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') },
      deps(box, mail('promo@loja.com', 'Ofertas'), [], recorded),
    );
    expect(recorded[0].update.count).toEqual({ day: NOW.toISOString().slice(0, 10), outcome: 'sender-not-allowed', dropDays: [old] });
    expect(JSON.stringify(recorded[0].update)).not.toContain('loja.com');
    expect(JSON.stringify(recorded[0].update)).not.toContain('Ofertas');
  });

  it('o que nenhuma automação quer não é entregue', async () => {
    const delivered: MailDelivery[] = [];
    const outcome = await receiveInboundMail(
      { addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') },
      deps(forwardBox(), mail('promo@loja.com', 'Ofertas'), delivered),
    );
    expect(outcome).toBe('ignored');
    expect(delivered).toEqual([]);
  });

  it('a confirmação do Gmail vai para a caixa, não para automação', async () => {
    const delivered: MailDelivery[] = [];
    const recorded: Recorded[] = [];
    const outcome = await receiveInboundMail(
      { addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') },
      deps(forwardBox(), mail('forwarding-noreply@google.com', '(#987654321) Gmail Forwarding Confirmation'), delivered, recorded),
    );
    expect(outcome).toBe('confirmation');
    expect(delivered).toEqual([]);
    expect(recorded[0].update.forwardingConfirmation?.code).toBe('987654321');
  });

  it('destinatário desconhecido, de outro domínio ou de caixa lida por IMAP é descartado sem erro', async () => {
    const parsed = mail('a@tjba.jus.br', 'x');
    expect(await receiveInboundMail({ addressing: { domain: DOMAIN, suffix: '' }, recipient: `zyxwvutsrqponmlkjihgfedc@${DOMAIN}`, raw: Buffer.from('x') }, deps(forwardBox(), parsed))).toBe('unknown-recipient');
    expect(await receiveInboundMail({ addressing: { domain: DOMAIN, suffix: '' }, recipient: `${TOKEN}@outro.com`, raw: Buffer.from('x') }, deps(forwardBox(), parsed))).toBe('unknown-recipient');
    const imapBox = forwardBox({ settings: { ...forwardBox().settings, source: 'imap' } });
    expect(await receiveInboundMail({ addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') }, deps(imapBox, parsed))).toBe('unknown-recipient');
  });

  it('com sufixo, recebe pelo endereço dela e pelo antigo, e ignora o de outra instalação', async () => {
    const parsed = mail('a@tjba.jus.br', 'Intimação');
    const addressing = { domain: DOMAIN, suffix: 'curatino' };
    expect(await receiveInboundMail({ addressing, recipient: `${TOKEN}_curatino@${DOMAIN}`, raw: Buffer.from('x') }, deps(forwardBox(), parsed))).toBe('delivered');
    expect(await receiveInboundMail({ addressing, recipient: RECIPIENT, raw: Buffer.from('x') }, deps(forwardBox(), parsed))).toBe('delivered');
    expect(await receiveInboundMail({ addressing, recipient: `${TOKEN}_outra@${DOMAIN}`, raw: Buffer.from('x') }, deps(forwardBox(), parsed))).toBe('unknown-recipient');
  });

  it('caixa desligada não entrega', async () => {
    const box = forwardBox({ settings: { ...forwardBox().settings, enabled: false } });
    expect(await receiveInboundMail({ addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') }, deps(box, mail('a@tjba.jus.br', 'x')))).toBe('disabled');
  });

  it('escritório suspenso recusa como caixa desligada, e nada é entregue (#121)', async () => {
    const delivered: MailDelivery[] = [];
    const suspended = { ...deps(forwardBox(), mail('a@tjba.jus.br', 'x'), delivered), organizationSuspended: async () => true };
    expect(await receiveInboundMail({ addressing: { domain: DOMAIN, suffix: '' }, recipient: RECIPIENT, raw: Buffer.from('x') }, suspended)).toBe('disabled');
    expect(delivered).toEqual([]);
  });
});
