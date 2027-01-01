import { describe, expect, it } from 'vitest';
import { isPortalReturnPath } from '../portalIdentity';
import { conversationsPlugin } from '../../../plugins/marketplace/conversations';
import {
  CONVERSATION_CONTINUE_DEFAULT_HOURS,
  CONVERSATION_CONTINUE_SETTING,
  CONVERSATION_IDENTITY_DAYS_SETTING,
  CONVERSATION_IDENTITY_DEFAULT_DAYS,
  CONVERSATION_IDENTITY_METHOD_SETTINGS,
  CONVERSATION_NOTICE_SETTING,
  CONVERSATION_RETENTION_DEFAULT_DAYS,
  CONVERSATION_RETENTION_SETTING,
  PERMISSION_CONVERSATIONS_MANAGE,
  PERMISSION_CONVERSATIONS_READ,
  PERMISSION_CONVERSATIONS_REPLY,
  conversationCredentialWarning,
  conversationPolicyOf,
  conversationPreview,
  conversationLinkPath,
  furthestDelivery,
  isServiceWindowOpen,
  maskConversationPhone,
} from './conversation';

const HOUR = 3_600_000;

describe('os ajustes das conversas', () => {
  it('a extensão declara as mesmas chaves e os mesmos padrões que o kernel lê', () => {
    const properties = (conversationsPlugin.manifest.contributes ?? [])
      .flatMap((one) => (one.metadata?.properties as { key: string; default: unknown }[] | undefined) ?? []);
    expect(Object.fromEntries(properties.map((one) => [one.key, one.default]))).toEqual({
      [CONVERSATION_CONTINUE_SETTING]: CONVERSATION_CONTINUE_DEFAULT_HOURS,
      [CONVERSATION_RETENTION_SETTING]: CONVERSATION_RETENTION_DEFAULT_DAYS,
      [CONVERSATION_NOTICE_SETTING]: '',
      [CONVERSATION_IDENTITY_DAYS_SETTING]: CONVERSATION_IDENTITY_DEFAULT_DAYS,
      ...Object.fromEntries(Object.values(CONVERSATION_IDENTITY_METHOD_SETTINGS).map((key) => [key, true])),
    });
  });

  it('a extensão declara as permissões que o kernel cobra', () => {
    const ids = JSON.stringify(conversationsPlugin.manifest.contributes);
    for (const id of [PERMISSION_CONVERSATIONS_READ, PERMISSION_CONVERSATIONS_REPLY, PERMISSION_CONVERSATIONS_MANAGE]) expect(ids).toContain(`"${id}"`);
  });

  it('valor fora da faixa cai no padrão, e zero desliga a pergunta', () => {
    expect(conversationPolicyOf({ [CONVERSATION_RETENTION_SETTING]: 0 }).retentionMs).toBe(365 * 24 * HOUR);
    expect(conversationPolicyOf({ [CONVERSATION_CONTINUE_SETTING]: 0 }).continueWithinMs).toBe(0);
    expect(conversationPolicyOf({ [CONVERSATION_NOTICE_SETTING]: '  oi ' }).firstContactNotice).toBe('oi');
  });

  it('os métodos de confirmação valem ligados, e cada um se desliga sozinho', () => {
    expect(conversationPolicyOf({}).identity).toEqual({ validForMs: 90 * 24 * HOUR, methods: ['portal-link', 'code'] });
    expect(conversationPolicyOf({ [CONVERSATION_IDENTITY_METHOD_SETTINGS.code]: false }).identity.methods).toEqual(['portal-link']);
  });
});

describe('a situação da entrega', () => {
  it('só anda para a frente', () => {
    expect(furthestDelivery('read', 'delivered')).toBe('read');
    expect(furthestDelivery('sent', 'read')).toBe('read');
    expect(furthestDelivery('sent', 'failed')).toBe('failed');
    expect(furthestDelivery('delivered', 'failed')).toBe('delivered');
    expect(furthestDelivery('failed', 'sent')).toBe('failed');
  });
});

it('a janela fecha 24 horas depois da última mensagem da pessoa', () => {
  expect(isServiceWindowOpen(HOUR, 24 * HOUR)).toBe(true);
  expect(isServiceWindowOpen(HOUR, 25 * HOUR)).toBe(false);
  expect(isServiceWindowOpen(0, HOUR)).toBe(false);
});

it('a prévia é uma linha só, e cabe', () => {
  expect(conversationPreview('a\n\n b')).toBe('a b');
  expect(conversationPreview('x'.repeat(500))).toHaveLength(140);
});

describe('o aviso da credencial', () => {
  const DAY = 86_400_000;
  const warn = (accessTokenExpiresAt: number | null, credentialRefusedAt: number | null) =>
    conversationCredentialWarning({ accessTokenExpiresAt, credentialRefusedAt }, 100 * DAY);

  it('vencido explica mais que recusado; perto de vencer só avisa', () => {
    expect(warn(99 * DAY, 99 * DAY)).toEqual({ kind: 'expired', at: 99 * DAY });
    expect(warn(null, 98 * DAY)).toEqual({ kind: 'refused', at: 98 * DAY });
    expect(warn(103 * DAY, null)).toEqual({ kind: 'expiring', at: 103 * DAY });
  });
  it('o que não vence, ou vence longe, não avisa', () => {
    expect(warn(null, null)).toBeNull();
    expect(warn(160 * DAY, null)).toBeNull();
  });
});

it('o endereço da confirmação serve de volta do acesso ao portal', () => {
  expect(isPortalReturnPath(conversationLinkPath('t 1', 'a.b-c'))).toBe(true);
  expect(conversationLinkPath('t')).toBe('/portal/t/conversation-link');
});

it('o telefone mascarado deixa reconhecer o próprio número, e só', () => {
  expect(maskConversationPhone('5571991234567')).toBe('+55*******4567');
  expect(maskConversationPhone('1234')).toBe('');
  expect(maskConversationPhone(null)).toBe('');
});
