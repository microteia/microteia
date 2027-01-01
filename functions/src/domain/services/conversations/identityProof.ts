import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import type { ConversationCodeOutcome, ConversationCodeRequest, ConversationLinkRequest } from '../../repositories/IConversationRepository';
import { isSameToken } from './conversationSignature';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** O link leva ao acesso do portal, que pode pedir outro e-mail no caminho; o código já está na caixa de entrada. */
export const IDENTITY_LINK_TTL_MS = 30 * MINUTE_MS;
export const IDENTITY_CODE_TTL_MS = 10 * MINUTE_MS;
export const IDENTITY_CODE_ATTEMPTS = 5;
export const IDENTITY_CODES_PER_HOUR = 3;
export const IDENTITY_CODES_PER_DAY = 6;

const MASK = '••••••';
const CODE_GROUP = /(?<!\d)\d{3}[\s-]?\d{3}(?!\d)/g;
/** "o código é 123 456" ainda é uma resposta; um parágrafo que cita um número de seis dígitos não é. */
const ANSWER_MAX_EXTRA = 24;

const hashToken = (secret: string): string => createHash('sha256').update(secret, 'utf8').digest('hex');
const hashCode = (salt: string, code: string): string => createHmac('sha256', salt).update(code, 'utf8').digest('hex');
const digitsOf = (text: string): string => text.replace(/\D+/g, '');

/** O contato vai no token porque é nele que o pedido está guardado. Só o hash da parte secreta fica no banco. */
export const newLinkRequest = (contactId: string, now: number): { token: string; request: ConversationLinkRequest } => {
  const secret = randomBytes(24).toString('base64url');
  return { token: `${contactId}.${secret}`, request: { hash: hashToken(secret), expiresAt: now + IDENTITY_LINK_TTL_MS } };
};

export const contactIdOfToken = (token: string): string | null => /^([a-f0-9]{40})\.[A-Za-z0-9_-]{32}$/.exec(token)?.[1] ?? null;

export const isLinkTokenValid = (request: ConversationLinkRequest | null | undefined, token: string, now: number): boolean =>
  !!request && request.expiresAt > now && isSameToken(request.hash, hashToken(token.slice(token.indexOf('.') + 1)));

/** `userId` nulo é a isca: um código que ninguém recebeu, com a mesma forma e o mesmo prazo. */
export const newCodeRequest = (userId: string | null, now: number): { code: string; request: ConversationCodeRequest } => {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const salt = randomBytes(16).toString('hex');
  return {
    code,
    request: {
      hash: hashCode(salt, code), salt, userId, sentAt: now, expiresAt: now + IDENTITY_CODE_TTL_MS,
      attemptsLeft: IDENTITY_CODE_ATTEMPTS, used: false, answers: {},
    },
  };
};

/** Os pedidos do último dia, que são os que contam — ou `null` quando não cabe mais um. */
export const reserveCodeRequest = (requestedAt: readonly number[] | undefined, now: number): number[] | null => {
  const recent = (requestedAt ?? []).filter((at) => now - at < DAY_MS);
  const lastHour = recent.filter((at) => now - at < 60 * MINUTE_MS);
  return recent.length >= IDENTITY_CODES_PER_DAY || lastHour.length >= IDENTITY_CODES_PER_HOUR ? null : [...recent, now];
};

export const IDENTITY_DESTINATION_WINDOW_MS = DAY_MS;

export interface CodeReading {
  /** O texto como pode ser guardado. */
  text: string;
  outcome: ConversationCodeOutcome | null;
  /** O pedido depois desta mensagem; `null` quando nada mudou. */
  next: ConversationCodeRequest | null;
}

/**
 * Lê a mensagem contra o código pedido, ANTES de ela ser gravada ou entregue a quem quer que seja.
 *
 * Só a mensagem que é praticamente o código conta como tentativa. A outra é comparada apenas para mascarar: se ela
 * também valesse como acerto, vários números num texto longo seriam tentativas de graça.
 */
export const readCodeAnswer = (request: ConversationCodeRequest | null | undefined, text: string, ref: string, now: number): CodeReading => {
  const groups = text.match(CODE_GROUP) ?? [];
  const silent: CodeReading = { text, outcome: null, next: null };
  if (!request || groups.length === 0 || now - request.expiresAt > DAY_MS) return silent;

  const matches = (group: string): boolean => isSameToken(request.hash, hashCode(request.salt, digitsOf(group)));
  const masked = { ...silent, text: text.replace(CODE_GROUP, MASK) };
  const answered = request.answers[ref];
  if (answered) return { ...masked, outcome: answered };

  const isAnswer = groups.length === 1 && text.length - groups[0].length <= ANSWER_MAX_EXTRA;
  if (request.used || !isAnswer) return { ...silent, text: text.replace(CODE_GROUP, (group) => (matches(group) ? MASK : group)) };

  const settle = (outcome: ConversationCodeOutcome, patch: Partial<ConversationCodeRequest>): CodeReading => ({
    ...masked, outcome, next: { ...request, ...patch, answers: { ...request.answers, [ref]: outcome } },
  });
  if (request.expiresAt <= now) return settle('expired', { used: true });
  if (request.userId && matches(groups[0])) return settle('confirmed', { used: true });
  const attemptsLeft = request.attemptsLeft - 1;
  return attemptsLeft > 0 ? settle('wrong', { attemptsLeft }) : settle('expired', { attemptsLeft: 0, used: true });
};
