import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ConversationThread } from '../../schema/conversation/conversation';
import { conversationMediaType } from './conversationMediaType';
import { conversationChoiceId, parseConversationChoice, routeInbound } from './conversationRouting';
import type { RoutingFacts } from './conversationRouting';
import { isSameToken, isValidHubSignature } from './conversationSignature';

const HOUR = 3_600_000;
const thread = (id: string, patch: Partial<ConversationThread> = {}): ConversationThread =>
  ({ id, status: 'queued', closedAt: null, continuationOf: null, ...patch }) as ConversationThread;
const closed = (id: string, closedAt: number): ConversationThread => thread(id, { status: 'closed', closedAt });
const route = (facts: Partial<RoutingFacts>) =>
  routeInbound({ open: null, last: null, quoted: null, choice: null, now: 100 * HOUR, continueWithinMs: 72 * HOUR, ...facts });

describe('routeInbound', () => {
  it('a conversa aberta recebe tudo, mesmo citando outra', () => {
    expect(route({ open: thread('a'), quoted: closed('b', 1) })).toEqual({ kind: 'open', threadId: 'a', settlesContinuation: false });
  });
  it('dentro do prazo nasce uma que pode continuar a anterior; fora dele, uma nova', () => {
    expect(route({ last: closed('a', 50 * HOUR) })).toEqual({ kind: 'new', continuationOf: 'a' });
    expect(route({ last: closed('a', 28 * HOUR) })).toEqual({ kind: 'new', continuationOf: null });
    expect(route({ last: closed('a', 99 * HOUR), continueWithinMs: 0 })).toEqual({ kind: 'new', continuationOf: null });
  });
  it('citar mensagem de conversa encerrada a reabre', () => {
    expect(route({ last: closed('b', 1), quoted: closed('a', 1) })).toEqual({ kind: 'reopen', threadId: 'a' });
  });
  it('"mesmo assunto" junta; "outro assunto" resolve; assumida por alguém não junta', () => {
    const open = thread('new', { continuationOf: 'old' });
    const last = closed('old', 1);
    expect(route({ open, last, choice: { action: 'continue', threadId: 'new' } })).toEqual({ kind: 'merge', from: 'new', into: 'old' });
    expect(route({ open, last, choice: { action: 'new', threadId: 'new' } })).toEqual({ kind: 'open', threadId: 'new', settlesContinuation: true });
    expect(route({ open: { ...open, status: 'human' }, last, choice: { action: 'continue', threadId: 'new' } }).kind).toBe('open');
  });
  it('o botão de uma pergunta antiga não decide a conversa de agora', () => {
    const open = thread('new', { continuationOf: 'old' });
    expect(route({ open, last: closed('old', 1), choice: { action: 'continue', threadId: 'outra' } }))
      .toEqual({ kind: 'open', threadId: 'new', settlesContinuation: false });
  });
  it('o id do botão vai e volta, e o de fora é ignorado', () => {
    expect(parseConversationChoice(conversationChoiceId({ action: 'new', threadId: 'Ab1' }))).toEqual({ action: 'new', threadId: 'Ab1' });
    expect(parseConversationChoice('thread:apagar:Ab1')).toBeNull();
    expect(parseConversationChoice(null)).toBeNull();
  });
});

describe('a assinatura do provedor', () => {
  const body = Buffer.from('{"a":"é"}');
  const header = `sha256=${createHmac('sha256', 'segredo').update(body).digest('hex')}`;
  it('aceita a certa e recusa a ausente, a errada, a de outro corpo e o segredo vazio', () => {
    expect(isValidHubSignature('segredo', header, body)).toBe(true);
    expect(isValidHubSignature('segredo', '', body)).toBe(false);
    expect(isValidHubSignature('outro', header, body)).toBe(false);
    expect(isValidHubSignature('segredo', header, Buffer.from('{}'))).toBe(false);
    expect(isValidHubSignature('', `sha256=${createHmac('sha256', '').update(body).digest('hex')}`, body)).toBe(false);
  });
  it('token vazio nunca confere', () => {
    expect(isSameToken('', '')).toBe(false);
    expect(isSameToken('abc', 'abc')).toBe(true);
    expect(isSameToken('abc', 'abcd')).toBe(false);
  });
});

describe('o tipo do arquivo', () => {
  it('vem dos bytes, e não do que foi declarado', () => {
    expect(conversationMediaType(Buffer.from('%PDF-1.7'), 'image/png')).toEqual({ contentType: 'application/pdf', inline: true });
  });
  it('HTML e imagem que não é imagem viram download genérico', () => {
    for (const declared of ['text/html', 'image/svg+xml', 'image/png', 'application/xhtml+xml; charset=utf-8', 'lixo']) {
      expect(conversationMediaType(Buffer.from('<script>'), declared)).toEqual({ contentType: 'application/octet-stream', inline: false });
    }
  });
  it('o áudio do telefone continua áudio', () => {
    expect(conversationMediaType(Buffer.from('\0\0\0 ftypM4A '), 'audio/mp4')).toEqual({ contentType: 'audio/mp4', inline: true });
  });
});
