import { describe, expect, it } from 'vitest';
import {
  EMPTY_MAILBOX_SETTINGS,
  MAILBOX_MAX_BACKFILL_DAYS,
  MAIL_FILTER_MAX_TERMS,
  MAIL_MESSAGE_RETENTION_DAYS,
  mailboxKeepsCursor,
  forwardingConfirmationOf,
  forwardingRuleOf,
  expiredInboundStatsDays,
  inboundStatsWithinWindow,
  mailFilterRefusals,
  mailInboundOutcomeOf,
  mailFilterWithoutSettings,
  resolveMailFilter,
  resolveMailFilterWithOrigin,
  MAIL_INBOUND_SUFFIX_PATTERN,
  mailInboundAddress,
  mailInboundTokenOf,
  hasMailFilter,
  mailAddressOf,
  mailFilterIssue,
  mailServerPrefilter,
  mailboxSettingsIssue,
  matchesMailFilter,
  matchesSenderTerm,
} from './mailbox';
import type { MailboxSettings } from './mailbox';

const message = (from: string, subject = 'Intimação eletrônica', attachmentCount = 0) => ({ from, subject, attachmentCount });

describe('matchesSenderTerm', () => {
  it('casa o endereço inteiro, sem diferença de maiúscula', () => {
    expect(matchesSenderTerm('Intimacao@TJBA.jus.br', 'intimacao@tjba.jus.br')).toBe(true);
    expect(matchesSenderTerm('outro@tjba.jus.br', 'intimacao@tjba.jus.br')).toBe(false);
  });

  it('lê o endereço de dentro do nome de exibição', () => {
    expect(mailAddressOf('"Tribunal" <intimacao@tjba.jus.br>')).toBe('intimacao@tjba.jus.br');
    expect(matchesSenderTerm('"Tribunal" <intimacao@tjba.jus.br>', '@tjba.jus.br')).toBe(true);
  });

  it('domínio com ou sem @ casa o domínio e os subdomínios, e não um domínio que só termina igual', () => {
    expect(matchesSenderTerm('a@tjba.jus.br', 'tjba.jus.br')).toBe(true);
    expect(matchesSenderTerm('a@mail.tjba.jus.br', '@tjba.jus.br')).toBe(true);
    expect(matchesSenderTerm('a@falsotjba.jus.br', 'tjba.jus.br')).toBe(false);
  });

  it('curinga de subdomínio casa qualquer subdomínio, e não o domínio nu', () => {
    expect(matchesSenderTerm('a@tjba.jus.br', '*.jus.br')).toBe(true);
    expect(matchesSenderTerm('a@jus.br', '*.jus.br')).toBe(false);
    expect(matchesSenderTerm('a@jus.br.evil.com', '*.jus.br')).toBe(false);
  });
});

describe('matchesMailFilter', () => {
  it('sem filtro, tudo passa', () => {
    expect(matchesMailFilter(undefined, message('a@b.com'))).toBe(true);
    expect(matchesMailFilter({ from: [], subject: [] }, message('a@b.com'))).toBe(true);
  });

  it('entre listas vale E; dentro de uma lista, OU', () => {
    const filter = { from: ['*.jus.br', 'recortedigital.adv.br'], subject: ['intimação', 'publicação'] };
    expect(matchesMailFilter(filter, message('a@tjba.jus.br', 'Nova INTIMACAO'))).toBe(true);
    expect(matchesMailFilter(filter, message('a@recortedigital.adv.br', 'Publicação do dia'))).toBe(true);
    expect(matchesMailFilter(filter, message('a@tjba.jus.br', 'Newsletter'))).toBe(false);
    expect(matchesMailFilter(filter, message('a@gmail.com', 'Intimação'))).toBe(false);
  });

  it('o assunto ignora acento e maiúscula', () => {
    expect(matchesMailFilter({ subject: ['Publicação'] }, message('a@b.com', 'publicacao disponivel'))).toBe(true);
  });

  it('anexo: true exige, false recusa, ausente não importa', () => {
    expect(matchesMailFilter({ hasAttachments: true }, message('a@b.com', 's', 0))).toBe(false);
    expect(matchesMailFilter({ hasAttachments: true }, message('a@b.com', 's', 2))).toBe(true);
    expect(matchesMailFilter({ hasAttachments: false }, message('a@b.com', 's', 1))).toBe(false);
    expect(matchesMailFilter({ hasAttachments: null }, message('a@b.com', 's', 1))).toBe(true);
  });
});

describe('mailFilterRefusals', () => {
  const filter = { from: ['notices@court.example'], subject: ['intimação'] };

  it('diz qual dimensão recusou — e todas as que recusaram, não só a primeira', () => {
    expect(mailFilterRefusals(filter, message('notices@court.example', 'Intimação – proc. 1'))).toEqual([]);
    expect(mailFilterRefusals(filter, message('new-sender@court.example', 'Intimação – proc. 3'))).toEqual(['sender-not-allowed']);
    expect(mailFilterRefusals(filter, message('notices@court.example', 'Newsletter'))).toEqual(['subject-not-matched']);
    expect(mailFilterRefusals(filter, message('a@gmail.com', 'Newsletter'))).toEqual(['sender-not-allowed', 'subject-not-matched']);
  });

  it('anexo exigido e anexo recusado são razões distintas', () => {
    expect(mailFilterRefusals({ hasAttachments: true }, message('a@b.com', 's', 0))).toEqual(['attachment-required']);
    expect(mailFilterRefusals({ hasAttachments: false }, message('a@b.com', 's', 1))).toEqual(['attachment-excluded']);
  });

  it('sem filtro, ou com listas vazias, não há recusa', () => {
    expect(mailFilterRefusals(null, message('a@b.com'))).toEqual([]);
    expect(mailFilterRefusals({ from: [' '], subject: [] }, message('a@b.com'))).toEqual([]);
  });

  it('a decisão é exatamente "nenhuma recusa", em toda combinação de filtro e mensagem', () => {
    const filters = [
      null,
      {},
      { from: ['*.jus.br', 'recortedigital.adv.br'] },
      { from: ['notices@court.example'], subject: ['intimação', 'publicação'] },
      { subject: ['Publicação'], hasAttachments: true },
      { from: ['@court.example'], hasAttachments: false },
    ];
    const messages = [
      message('a@tjba.jus.br', 'Nova INTIMACAO', 0),
      message('notices@court.example', 'publicacao disponivel', 1),
      message('"Court" <new-sender@court.example>', 'Newsletter', 2),
      message('a@gmail.com', '', 0),
    ];
    for (const one of filters) {
      for (const msg of messages) {
        expect(matchesMailFilter(one, msg)).toBe(mailFilterRefusals(one, msg).length === 0);
      }
    }
  });
});

describe('hasMailFilter e mailFilterIssue', () => {
  it('termos em branco não contam como filtro', () => {
    expect(hasMailFilter({ from: ['  '], subject: [] })).toBe(false);
    expect(hasMailFilter({ hasAttachments: false })).toBe(true);
  });

  it('recusa lista longa demais, termo que não é texto e remetente com espaço ou curinga nu', () => {
    expect(mailFilterIssue({ from: Array.from({ length: MAIL_FILTER_MAX_TERMS + 1 }, (_, i) => `a${i}.com`) }))
      .toBe('@core.automation/mail.filter.too-many');
    expect(mailFilterIssue({ subject: [1 as unknown as string] })).toBe('@core.automation/mail.filter.invalid');
    expect(mailFilterIssue({ from: ['a b.com'] })).toBe('@core.automation/mail.filter.sender-invalid');
    expect(mailFilterIssue({ from: ['*'] })).toBe('@core.automation/mail.filter.sender-invalid');
    expect(mailFilterIssue({ from: ['*.jus.br'], subject: ['x'] })).toBeNull();
  });
});

describe('mailServerPrefilter', () => {
  it('sem automação, ou com uma que aceita qualquer remetente e assunto, pede tudo', () => {
    expect(mailServerPrefilter([])).toEqual({ kind: 'all' });
    expect(mailServerPrefilter([{ from: ['a.com'] }, null])).toEqual({ kind: 'all' });
  });

  it('todas restringem o remetente: pede a união dos remetentes, sem curinga nem @', () => {
    expect(mailServerPrefilter([{ from: ['*.jus.br'] }, { from: ['@b.com', 'x@c.com'], subject: ['s'] }]))
      .toEqual({ kind: 'from', terms: ['jus.br', 'b.com', 'x@c.com'] });
  });

  it('uma sem remetente, todas com assunto: pede a união dos assuntos', () => {
    expect(mailServerPrefilter([{ from: ['a.com'], subject: ['fatura'] }, { subject: ['pedido'] }]))
      .toEqual({ kind: 'subject', terms: ['fatura', 'pedido'] });
  });

  it('uma restringe só remetente e outra só assunto: pede tudo, porque nenhuma dimensão serve às duas', () => {
    expect(mailServerPrefilter([{ from: ['a.com'] }, { subject: ['pedido'] }])).toEqual({ kind: 'all' });
  });
});

describe('mailboxSettingsIssue', () => {
  const valid: MailboxSettings = {
    ...EMPTY_MAILBOX_SETTINGS,
    name: 'Intimações',
    imap: { host: 'imap.gmail.com', port: 993, secure: true, username: 'me@gmail.com', folder: 'INBOX' },
  };

  it('aceita a configuração completa', () => {
    expect(mailboxSettingsIssue(valid)).toBeNull();
  });

  it('cobra nome, servidor, porta, usuário e intervalo dentro do tique', () => {
    expect(mailboxSettingsIssue({ ...valid, name: ' ' })).toBe('@core.automation/mailbox.issue.name');
    expect(mailboxSettingsIssue({ ...valid, imap: { ...valid.imap, host: 'imap gmail.com' } })).toBe('@core.automation/mailbox.issue.host');
    expect(mailboxSettingsIssue({ ...valid, imap: { ...valid.imap, port: 70000 } })).toBe('@core.automation/mailbox.issue.port');
    expect(mailboxSettingsIssue({ ...valid, imap: { ...valid.imap, username: '' } })).toBe('@core.automation/mailbox.issue.username');
    expect(mailboxSettingsIssue({ ...valid, pollEveryMinutes: 1 })).toBe('@core.automation/mailbox.issue.interval');
    expect(mailboxSettingsIssue({ ...valid, pollEveryMinutes: 7.5 })).toBe('@core.automation/mailbox.issue.interval');
  });
});

describe('encaminhamento — endereço e confirmação', () => {
  const token = 'abcdefghijklmnopqrstuvwx';

  const plain = { domain: 'in.example.com', suffix: '' };
  const suffixed = { domain: 'in.example.com', suffix: 'curatino' };

  it('lê o código do destinatário do envelope, com ou sem etiqueta, só no domínio da instalação', () => {
    expect(mailInboundTokenOf(`${token}@in.example.com`, plain)).toBe(token);
    expect(mailInboundTokenOf(`<${token.toUpperCase()}+gmail@IN.example.com>`, plain)).toBe(token);
    expect(mailInboundTokenOf(`${token}@outro.com`, plain)).toBeNull();
    expect(mailInboundTokenOf('curto@in.example.com', plain)).toBeNull();
  });

  it('monta o endereço com o sufixo da instalação, e sem ele quando não há', () => {
    expect(mailInboundAddress(token, plain)).toBe(`${token}@in.example.com`);
    expect(mailInboundAddress(token, suffixed)).toBe(`${token}_curatino@in.example.com`);
  });

  it('com sufixo, aceita o endereço dela e o antigo sem sufixo — e recusa o sufixo de outra instalação', () => {
    expect(mailInboundTokenOf(`${token}_curatino@in.example.com`, suffixed)).toBe(token);
    expect(mailInboundTokenOf(`${token}_CURATINO+gmail@in.example.com`, suffixed)).toBe(token);
    expect(mailInboundTokenOf(`${token}@in.example.com`, suffixed)).toBe(token);
    expect(mailInboundTokenOf(`${token}_outra@in.example.com`, suffixed)).toBeNull();
    expect(mailInboundTokenOf(`${token}_curatino@in.example.com`, plain)).toBeNull();
    expect(mailInboundTokenOf(`${token}_@in.example.com`, suffixed)).toBeNull();
    expect(mailInboundTokenOf(`${token}_@in.example.com`, plain)).toBeNull();
  });

  it('o sufixo é só letras minúsculas e dígitos', () => {
    expect(MAIL_INBOUND_SUFFIX_PATTERN.test('curatino')).toBe(true);
    expect(MAIL_INBOUND_SUFFIX_PATTERN.test('dev2')).toBe(true);
    expect(MAIL_INBOUND_SUFFIX_PATTERN.test('')).toBe(false);
    expect(MAIL_INBOUND_SUFFIX_PATTERN.test('cura_tino')).toBe(false);
    expect(MAIL_INBOUND_SUFFIX_PATTERN.test('cura-tino')).toBe(false);
    expect(MAIL_INBOUND_SUFFIX_PATTERN.test('Curatino')).toBe(false);
  });

  it('reconhece a confirmação de encaminhamento do Gmail, com o código e o link', () => {
    const confirmation = forwardingConfirmationOf({
      from: 'Equipe do Gmail <forwarding-noreply@google.com>',
      subject: '(#123456789) Confirmação de encaminhamento do Gmail - Receber e-mails de pessoa@gmail.com',
      text: 'Para permitir, clique em https://mail-settings.google.com/mail/vf-%5BABC%5D-xyz?param=1 e pronto.',
    }, new Date('2026-11-14T10:00:00.000Z'));
    expect(confirmation).toEqual({
      code: '123456789',
      url: 'https://mail-settings.google.com/mail/vf-%5BABC%5D-xyz?param=1',
      receivedAt: '2026-11-14T10:00:00.000Z',
    });
  });

  it('não confunde e-mail comum com a confirmação', () => {
    expect(forwardingConfirmationOf({ from: 'a@tjba.jus.br', subject: '(#123456789)', text: '' }, new Date())).toBeNull();
  });

  it('a caixa de encaminhamento não cobra servidor, usuário nem intervalo', () => {
    expect(mailboxSettingsIssue({ ...EMPTY_MAILBOX_SETTINGS, name: 'Intimações', source: 'forward' })).toBeNull();
  });
});

describe('filtro que lê configuração do escritório', () => {
  const filter = { from: ['*.jus.br'], fromSetting: 'push.allowedSenders', subject: ['intimação'], subjectSetting: 'push.allowedSubjects' };

  it('a lista preenchida substitui os termos declarados; vazia ou ausente, eles valem', () => {
    expect(resolveMailFilter(filter, { 'push.allowedSenders': ['tjba.jus.br', ' '], 'push.allowedSubjects': [] })).toEqual({
      from: ['tjba.jus.br'], subject: ['intimação'], hasAttachments: null,
    });
    expect(resolveMailFilter(filter, {})?.from).toEqual(['*.jus.br']);
  });

  it('diz de onde veio cada lista: da configuração preenchida, ou da declaração — e qual configuração estava vazia', () => {
    const resolved = resolveMailFilterWithOrigin(filter, { 'push.allowedSenders': ['notices@court.example'] });
    expect(resolved.filter?.from).toEqual(['notices@court.example']);
    expect(resolved.origin).toEqual({
      from: { source: 'setting', key: 'push.allowedSenders' },
      subject: { source: 'declaration', emptySetting: 'push.allowedSubjects' },
    });
    expect(resolveMailFilterWithOrigin({ from: ['a.com'] }, {}).origin.from).toEqual({ source: 'declaration', emptySetting: null });
    expect(resolveMailFilterWithOrigin(null, {})).toEqual({
      filter: null,
      origin: { from: { source: 'declaration', emptySetting: null }, subject: { source: 'declaration', emptySetting: null } },
    });
  });

  it('o filtro resolvido com a origem é o mesmo da entrega', () => {
    for (const values of [{}, { 'push.allowedSenders': ['tjba.jus.br'] }, { 'push.allowedSubjects': ['prazo'] }]) {
      expect(resolveMailFilterWithOrigin(filter, values).filter).toEqual(resolveMailFilter(filter, values));
    }
  });

  it('o motor confere só o que não depende de configuração', () => {
    expect(mailFilterWithoutSettings({ ...filter, hasAttachments: true })).toEqual({ from: null, subject: null, hasAttachments: true });
    expect(mailFilterWithoutSettings({ from: ['a.com'] })).toEqual({ from: ['a.com'], subject: null, hasAttachments: null });
  });

  it('só citar a configuração já é filtro, e a chave precisa ser uma chave', () => {
    expect(hasMailFilter({ fromSetting: 'push.allowedSenders' })).toBe(true);
    expect(mailFilterIssue({ fromSetting: 'push allowed' })).toBe('@core.automation/mail.filter.setting-invalid');
    expect(mailFilterIssue({ fromSetting: 'push.allowedSenders' })).toBeNull();
  });

  it('a janela da primeira leitura vai de 0 a 30 dias, inteiros', () => {
    const base = { ...EMPTY_MAILBOX_SETTINGS, name: 'x', imap: { host: 'imap.x.com', port: 993, secure: true, username: 'u', folder: 'INBOX' } };
    expect(mailboxSettingsIssue({ ...base, backfillDays: 3 })).toBeNull();
    expect(mailboxSettingsIssue({ ...base, backfillDays: 31 })).toBe('@core.automation/mailbox.issue.backfill');
    expect(mailboxSettingsIssue({ ...base, backfillDays: 1.5 })).toBe('@core.automation/mailbox.issue.backfill');
  });
});

describe('mailboxKeepsCursor — o ponto de leitura ao salvar', () => {
  const caixa: MailboxSettings = {
    ...EMPTY_MAILBOX_SETTINGS,
    name: 'Escritório',
    imap: { ...EMPTY_MAILBOX_SETTINGS.imap, host: 'imap.exemplo.com', username: 'caixa@exemplo.com' },
    subscriptions: ['wf-a', 'wf-b'],
  };

  it('mantém o ponto quando nada que o invalida mudou', () => {
    expect(mailboxKeepsCursor(caixa, { ...caixa, name: 'Outro nome', pollEveryMinutes: 15 })).toBe(true);
    expect(mailboxKeepsCursor(caixa, { ...caixa, subscriptions: ['wf-b', 'wf-a'] })).toBe(true);
  });

  it('zera o ponto quando muda a conta ou as automações', () => {
    expect(mailboxKeepsCursor(caixa, { ...caixa, imap: { ...caixa.imap, folder: 'Intimações' } })).toBe(false);
    expect(mailboxKeepsCursor(caixa, { ...caixa, subscriptions: ['wf-a'] })).toBe(false);
  });

  it('zera o ponto quando a janela de dias muda para mais que zero: é o pedido de buscar para trás', () => {
    expect(mailboxKeepsCursor(caixa, { ...caixa, backfillDays: 3 })).toBe(false);
    expect(mailboxKeepsCursor({ ...caixa, backfillDays: 3 }, { ...caixa, backfillDays: 7 })).toBe(false);
  });

  it('mantém o ponto quando a janela fica igual ou vai a zero — zerar perderia o que chegou desde a última leitura', () => {
    expect(mailboxKeepsCursor({ ...caixa, backfillDays: 3 }, { ...caixa, backfillDays: 3 })).toBe(true);
    expect(mailboxKeepsCursor({ ...caixa, backfillDays: 3 }, { ...caixa, backfillDays: 0 })).toBe(true);
  });

  it('a marca do que foi entregue dura mais que a janela maior, com a folga do SINCE por dia', () => {
    expect(MAIL_MESSAGE_RETENTION_DAYS).toBeGreaterThanOrEqual(MAILBOX_MAX_BACKFILL_DAYS + 2);
  });
});

describe('forwardingRuleOf', () => {
  it('uma automação: a busca do Gmail com remetentes e assunto, sem o curinga que o Gmail não entende', () => {
    expect(forwardingRuleOf([{ from: ['*.example.com', '@example.org', 'alguem@example.net'], subject: ['Aviso de prazo'] }])).toEqual({
      senders: ['example.com', 'example.org', 'alguem@example.net'],
      subjects: ['Aviso de prazo'],
      gmailQuery: 'from:(example.com OR example.org OR alguem@example.net) subject:"Aviso de prazo"',
    });
  });

  it('duas automações: grupos ligados por OR; as listas só unem a dimensão que todas restringem', () => {
    const rule = forwardingRuleOf([
      { from: ['example.com'], hasAttachments: true },
      { from: ['example.org'], subject: ['Pedido'] },
    ]);
    expect(rule.gmailQuery).toBe('(from:example.com has:attachment) OR (from:example.org subject:Pedido)');
    expect(rule.senders).toEqual(['example.com', 'example.org']);
    expect(rule.subjects).toEqual([]);
  });

  it('basta uma automação aceitar tudo para a regra aceitar tudo; sem automação, também', () => {
    const everything = { senders: [], subjects: [], gmailQuery: null };
    expect(forwardingRuleOf([{ from: ['example.com'] }, null])).toEqual(everything);
    expect(forwardingRuleOf([{ from: [], subject: [] }])).toEqual(everything);
    expect(forwardingRuleOf([])).toEqual(everything);
  });

  it('a mesma automação duas vezes não repete o grupo, e termos repetidos saem uma vez', () => {
    const rule = forwardingRuleOf([{ from: ['Example.com', 'example.com'] }, { from: ['example.com'] }]);
    expect(rule.gmailQuery).toBe('from:example.com');
    expect(rule.senders).toEqual(['example.com']);
  });
});

describe('contagens do encaminhamento (#145)', () => {
  const NOW = new Date('2026-12-20T15:00:00.000Z');

  it('o desfecho do ignorado é o motivo em que todas as automações concordam; se discordam, mixed', () => {
    const msg = message('promo@loja.com', 'Ofertas');
    expect(mailInboundOutcomeOf('delivered', [], msg)).toBe('delivered');
    expect(mailInboundOutcomeOf('duplicate', [], msg)).toBe('duplicate');
    expect(mailInboundOutcomeOf('ignored', [], msg)).toBe('no-automation');
    expect(mailInboundOutcomeOf('ignored', [{ from: ['court.example'] }, { from: ['tjba.jus.br'], subject: ['x'] }], msg)).toBe('sender-not-allowed');
    expect(mailInboundOutcomeOf('ignored', [{ from: ['court.example'] }, { subject: ['intimação'] }], msg)).toBe('mixed');
  });

  it('a janela guarda 7 dias contando hoje, o mais recente primeiro', () => {
    const stats = { '2026-12-13': { delivered: 9 }, '2026-12-14': { delivered: 1 }, '2026-12-20': { 'subject-not-matched': 4 } };
    expect(expiredInboundStatsDays(Object.keys(stats), NOW)).toEqual(['2026-12-13']);
    expect(inboundStatsWithinWindow(stats, NOW)).toEqual([
      { day: '2026-12-20', counts: { 'subject-not-matched': 4 } },
      { day: '2026-12-14', counts: { delivered: 1 } },
    ]);
  });
});
