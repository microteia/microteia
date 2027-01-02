// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/conversation/conversation.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * As CONVERSAS com quem é de fora do escritório (#177, #178): alguém escreve para o número dele, e a
 * equipe responde do espaço de trabalho.
 *
 * O CANAL (por onde a mensagem anda) é separado da CONVERSA (o atendimento): nada aqui, fora
 * `CONVERSATION_TRANSPORTS`, sabe que o primeiro transporte é o WhatsApp.
 *
 * Os nomes das coleções não são `conversations` nem `messages` porque uma tela É uma coleção: reservar a
 * palavra derrubaria a tela que algum escritório já tenha com ela.
 */
export const CONVERSATION_CHANNELS_COLLECTION = 'conversationChannels';
export const CONVERSATION_CONTACTS_COLLECTION = 'conversationContacts';
export const CONVERSATION_THREADS_COLLECTION = 'conversationThreads';
export const CONVERSATION_MESSAGES_SUBCOLLECTION = 'messages';
/** Id da mensagem no transporte → onde ela está aqui. É a trava contra a entrega repetida. */
export const CONVERSATION_REFS_COLLECTION = 'conversationMessageRefs';
/** O que o webhook recebeu e ainda não foi processado. */
export const CONVERSATION_EVENTS_COLLECTION = 'conversationEvents';
/** A pasta dos arquivos no Storage, sob `tenants/{t}/`. Fechada para o curinga das regras. */
export const CONVERSATION_MEDIA_FOLDER = 'conversationMedia';

/**
 * As permissões. O prefixo não é `conversations`, pela razão de cima: uma tela com esse nome renderia
 * `conversations.read` sozinha, e as duas passariam a ser a mesma.
 */
export const PERMISSION_CONVERSATIONS_READ = 'conversation-inbox.read';
export const PERMISSION_CONVERSATIONS_REPLY = 'conversation-inbox.reply';
export const PERMISSION_CONVERSATIONS_MANAGE = 'conversation-inbox.manage';

export const CONVERSATION_INBOX_PAGE_KEY = 'conversation-inbox';
export const CONVERSATION_CHANNELS_PAGE_KEY = 'conversation-channels';
/** Cada conversa aberta é uma aba própria. */
export const CONVERSATION_TAB_PREFIX = 'view-conversation:';
export const conversationTabKey = (threadId: string): string => `${CONVERSATION_TAB_PREFIX}${threadId}`;
export const conversationOfTab = (tabKey: string): string => tabKey.slice(CONVERSATION_TAB_PREFIX.length);

/**
 * O conjunto de etiquetas das conversas. Quem o DECLARA é a extensão (`tagLists`), como qualquer outro: é a
 * declaração que libera a gravação nas regras e rende as permissões. O kernel só sabe o nome dele.
 */
export const CONVERSATION_TAGS_COLLECTION = 'conversationTags';
export const CONVERSATION_MAX_TAGS = 20;

export const CONVERSATION_TRANSPORTS = ['whatsapp-cloud'] as const;
export type ConversationTransportKind = (typeof CONVERSATION_TRANSPORTS)[number];

/** Depois da última mensagem da pessoa, por quanto tempo o transporte aceita texto livre. */
export const CONVERSATION_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CONVERSATION_TEXT_MAX_LENGTH = 4096;
export const CONVERSATION_NOTE_MAX_LENGTH = 4000;
export const CONVERSATION_PREVIEW_MAX_LENGTH = 140;
export const CONVERSATION_MEDIA_MAX_BYTES = 20 * 1024 * 1024;
/** Quantas mensagens a junção de uma conversa provisória com a anterior move numa transação. */
export const CONVERSATION_MERGE_MAX_MESSAGES = 100;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type ConversationThreadStatus = 'queued' | 'human' | 'closed';
export const CONVERSATION_OPEN_STATUSES: readonly ConversationThreadStatus[] = ['queued', 'human'];

export type ConversationDeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

export type ConversationMediaKind = 'image' | 'audio' | 'video' | 'document' | 'sticker';

export type ConversationMediaState = 'pending' | 'stored' | 'too-large' | 'unavailable';

export interface ConversationMedia {
  kind: ConversationMediaKind;
  name: string;
  contentType: string;
  size: number;
  state: ConversationMediaState;
  storagePath: string | null;
}

export interface ConversationAuthor {
  kind: 'contact' | 'member' | 'system';
  id: string;
  name: string;
}

export interface ConversationMessage {
  id: string;
  /** `note` é da equipe e nunca sai do escritório. */
  direction: 'in' | 'out' | 'note';
  author: ConversationAuthor;
  /** O texto como foi escrito ou, no aviso do sistema, como foi enviado. */
  text: string;
  media: ConversationMedia | null;
  /** O tipo que esta versão não sabe mostrar: a tela diz que algo chegou, em vez de omitir. */
  unsupported: string | null;
  /** O id da mensagem que esta cita, quando ela é conhecida daqui. */
  replyTo: string | null;
  /** A hora do TRANSPORTE, em ms: a entrega pode chegar fora de ordem. */
  sentAt: number;
  status: ConversationDeliveryStatus | null;
  error: string | null;
}

export interface ConversationThread {
  id: string;
  channelId: string;
  channelName: string;
  contactId: string;
  contactName: string;
  contactPhone: string | null;
  status: ConversationThreadStatus;
  assigneeId: string | null;
  assigneeName: string;
  preview: string;
  unread: number;
  createdAt: number;
  lastMessageAt: number;
  /** A última mensagem DELA — é o que abre a janela de 24 horas. */
  lastInboundAt: number;
  closedAt: number | null;
  /** A mensagem que abriu a contagem de não lidas: é por ela que a equipe é avisada, uma vez. */
  unreadSinceRef: string | null;
  /** As etiquetas aplicadas. Ausente nas conversas de antes delas. */
  tagIds?: string[];
  /** A mensagem que criou a conversa. */
  firstRef: string | null;
  /** A conversa encerrada há pouco que esta pode continuar, enquanto a pessoa não responde qual é. */
  continuationOf: string | null;
}

export interface ConversationChannelSettings {
  name: string;
  transport: ConversationTransportKind;
  phoneNumberId: string;
  /** A conta do provedor dona da linha. Opcional: só o teste a usa, quando o token não diz quais contas alcança. */
  accountId: string;
  enabled: boolean;
}

export type ConversationSecretKey = 'accessToken' | 'appSecret' | 'verifyToken';

export interface ConversationChannelView extends ConversationChannelSettings {
  id: string;
  /** O número como a Meta o mostra, conferido no teste. */
  displayPhone: string | null;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  /** O endereço e a senha de validação que a pessoa cola no painel do provedor. */
  webhookUrl: string | null;
  verifyToken: string;
  lastReceivedAt: number | null;
  /** Quando o token vence, como o provedor disse no último teste. `null`: não vence, ou ainda não se sabe. */
  accessTokenExpiresAt: number | null;
  /** Desde quando o provedor recusa o token gravado. */
  credentialRefusedAt: number | null;
}

/**
 * A conta do provedor precisa mandar os eventos ao aplicativo, e essa ligação é separada do endereço: sem ela
 * tudo parece certo e nada chega. `created`: faltava, e o teste a criou. `unchecked`: não deu para conferir.
 * `account-needed`: o token não diz quais contas alcança, e o canal também não — é o caso do usuário do sistema.
 */
export type ConversationChannelLink = 'linked' | 'created' | 'unchecked' | 'account-needed';

export interface ConversationChannelTestResult {
  ok: boolean;
  displayPhone: string | null;
  error: string | null;
  link: ConversationChannelLink | null;
}

export interface ConversationCredentialWarning {
  kind: 'refused' | 'expired' | 'expiring';
  at: number;
}

const CREDENTIAL_NOTICE_MS = 7 * DAY_MS;

export const conversationCredentialWarning = (
  { credentialRefusedAt, accessTokenExpiresAt }: Pick<ConversationChannelView, 'credentialRefusedAt' | 'accessTokenExpiresAt'>,
  now: number,
): ConversationCredentialWarning | null => {
  if (accessTokenExpiresAt !== null && accessTokenExpiresAt <= now) return { kind: 'expired', at: accessTokenExpiresAt };
  if (credentialRefusedAt !== null) return { kind: 'refused', at: credentialRefusedAt };
  if (accessTokenExpiresAt !== null && accessTokenExpiresAt - now < CREDENTIAL_NOTICE_MS) return { kind: 'expiring', at: accessTokenExpiresAt };
  return null;
};

export const EMPTY_CONVERSATION_CHANNEL: ConversationChannelSettings = {
  name: '',
  transport: 'whatsapp-cloud',
  phoneNumberId: '',
  accountId: '',
  enabled: true,
};

/** A referência da frase do primeiro problema, ou `null`. A mesma conta na tela e na callable. */
export const conversationChannelIssue = (settings: ConversationChannelSettings): string | null => {
  if (!settings.name.trim()) return '@core.conversations/channel.issue.name';
  if (!/^\d{5,30}$/.test(settings.phoneNumberId)) return '@core.conversations/channel.issue.phone-number-id';
  if (settings.accountId && !/^\d{5,30}$/.test(settings.accountId)) return '@core.conversations/channel.issue.account-id';
  return null;
};

export const isServiceWindowOpen = (lastInboundAt: number, now: number): boolean =>
  lastInboundAt > 0 && now - lastInboundAt < CONVERSATION_SERVICE_WINDOW_MS;

export const isOpenThread = (status: ConversationThreadStatus): boolean => status !== 'closed';

/** Só para a frente: um "enviado" atrasado não desfaz o "lido", e a falha é definitiva. */
const DELIVERY_RANK: Record<ConversationDeliveryStatus, number> = { pending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
export const furthestDelivery = (
  current: ConversationDeliveryStatus | null,
  next: ConversationDeliveryStatus,
): ConversationDeliveryStatus => {
  if (current === null) return next;
  // O que já chegou ao aparelho não falhou: a falha depois do "entregue" é de outra tentativa.
  if (next === 'failed' && DELIVERY_RANK[current] >= DELIVERY_RANK.delivered) return current;
  return DELIVERY_RANK[next] > DELIVERY_RANK[current] ? next : current;
};

export const conversationPreview = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= CONVERSATION_PREVIEW_MAX_LENGTH ? flat : `${flat.slice(0, CONVERSATION_PREVIEW_MAX_LENGTH - 1)}…`;
};

export const conversationMediaPath = (tenantId: string, threadId: string, messageId: string): string =>
  `tenants/${tenantId}/${CONVERSATION_MEDIA_FOLDER}/${threadId}/${messageId}`;

export const CONVERSATION_CONTINUE_SETTING = 'conversations.continueWithinHours';
export const CONVERSATION_RETENTION_SETTING = 'conversations.retentionDays';
export const CONVERSATION_NOTICE_SETTING = 'conversations.firstContactNotice';
/** Um ajuste por método: `false` desliga aquele. */
export const CONVERSATION_IDENTITY_METHOD_SETTINGS: Record<ConversationIdentityMethod, string> = {
  'portal-link': 'conversations.identityPortalLink',
  code: 'conversations.identityCode',
};
export const CONVERSATION_IDENTITY_DAYS_SETTING = 'conversations.identityValidForDays';
/** O limite do título de um botão no transporte mais estreito. */
export const CONVERSATION_BUTTON_MAX_LENGTH = 20;

/**
 * Os ajustes do escritório. O kernel os LÊ, e a extensão os declara — com estes mesmos padrões, o que
 * `conversation.test.ts` confere.
 */
export interface ConversationPolicy {
  continueWithinMs: number;
  retentionMs: number;
  /** Texto do escritório, enviado uma vez a quem escreve pela primeira vez. Vazio = nada. */
  firstContactNotice: string;
  identity: ConversationIdentityPolicy;
}

export const CONVERSATION_CONTINUE_DEFAULT_HOURS = 72;
export const CONVERSATION_RETENTION_DEFAULT_DAYS = 365;
export const CONVERSATION_IDENTITY_DEFAULT_DAYS = 90;

const boundedNumber = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
const settingText = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export const conversationPolicyOf = (values: Record<string, unknown>): ConversationPolicy => ({
  continueWithinMs: boundedNumber(values[CONVERSATION_CONTINUE_SETTING], CONVERSATION_CONTINUE_DEFAULT_HOURS, 0, 720) * HOUR_MS,
  retentionMs: boundedNumber(values[CONVERSATION_RETENTION_SETTING], CONVERSATION_RETENTION_DEFAULT_DAYS, 1, 3650) * DAY_MS,
  firstContactNotice: settingText(values[CONVERSATION_NOTICE_SETTING], 1000),
  identity: {
    validForMs: boundedNumber(values[CONVERSATION_IDENTITY_DAYS_SETTING], CONVERSATION_IDENTITY_DEFAULT_DAYS, 1, 365) * DAY_MS,
    methods: CONVERSATION_IDENTITY_METHODS.filter((method) => values[CONVERSATION_IDENTITY_METHOD_SETTINGS[method]] !== false),
  },
});

/**
 * A IDENTIDADE de quem escreve (#179). O número diz de que conta do provedor a mensagem saiu, e não quem é a
 * pessoa: só um vínculo confirmado com um convidado do portal diz isso, e ele não é o acesso — toda leitura
 * confere de novo o convite vivo.
 */
export const CONVERSATION_IDENTITY_METHODS = ['portal-link', 'code'] as const;
export type ConversationIdentityMethod = (typeof CONVERSATION_IDENTITY_METHODS)[number];

export interface ConversationIdentityPolicy {
  validForMs: number;
  methods: ConversationIdentityMethod[];
}

/** O que a equipe vê. Não há "reconhecido" aqui: dizê-lo contaria que existe um cadastro com aquele número. */
export interface ConversationIdentityView {
  verified: { name: string; method: ConversationIdentityMethod; expiresAt: number } | null;
  methods: ConversationIdentityMethod[];
}

/** Mais que isto com o mesmo número não é escolha, é cadastro a corrigir. */
export const CONVERSATION_MAX_RECORDS = 10;

/**
 * Um cadastro que tem o número de quem escreve (#183). Só chega a quem pode convidar e pode vê-lo: é o escritório
 * lendo o próprio cadastro, e não a conversa contando que ele existe.
 */
export interface ConversationRecord {
  collection: string;
  recordId: string;
  /** O nome da tela e o título do registro, para quem atende reconhecer a pessoa. */
  screen: string;
  title: string;
  email: string | null;
  access: 'guest' | 'invitable' | 'no-email';
}

/** Um vínculo, como o escritório o lista e como o convidado vê os dele. O telefone vai mascarado. */
export interface ConversationIdentityLinkView {
  contactId: string;
  contactName: string;
  contactPhone: string;
  channelName: string;
  guestName: string;
  guestEmail: string;
  method: ConversationIdentityMethod;
  linkedAt: number;
  expiresAt: number;
}

/** O que a página do link mostra ANTES de confirmar: é por aqui que a pessoa percebe um link que não é dela. */
export interface ConversationLinkPreview {
  contactName: string;
  contactPhone: string;
  channelName: string;
}

/** A página do portal que confirma o vínculo e, sem `token`, lista os que a pessoa tem. */
export const CONVERSATION_LINK_PAGE = 'conversation-link';
export const conversationLinkPath = (tenantId: string, token = ''): string =>
  `/portal/${encodeURIComponent(tenantId)}/${CONVERSATION_LINK_PAGE}${token ? `?token=${encodeURIComponent(token)}` : ''}`;

/** Só os extremos: bastam para a pessoa reconhecer o próprio número, e não entregam o de ninguém a quem recebeu o link por engano. */
export const maskConversationPhone = (phone: string | null): string => {
  const digits = (phone ?? '').replace(/\D+/g, '');
  return digits.length < 7 ? '' : `+${digits.slice(0, 2)}${'*'.repeat(digits.length - 6)}${digits.slice(-4)}`;
};

/** O que a tela pede à callable `manageConversations`. */
export type ConversationRequest = { tenantId: string } & (
  | { op: 'channels' }
  | {
      op: 'saveChannel';
      id?: string;
      settings: ConversationChannelSettings;
      /** Ausente ou vazio MANTÉM o gravado: o formulário nunca os recebe de volta. */
      accessToken?: string;
      appSecret?: string;
    }
  | { op: 'testChannel' | 'removeChannel'; id: string }
  | { op: 'claim' | 'release' | 'close' | 'reopen' | 'markRead' | 'erase'; threadId: string }
  | { op: 'transfer'; threadId: string; memberId: string }
  | { op: 'setTags'; threadId: string; tagIds: string[] }
  /** `requestId` nasce na tela: o clique repetido, ou a chamada refeita, não manda duas mensagens. */
  | { op: 'reply' | 'note'; threadId: string; requestId: string; text: string }
  | { op: 'agents' }
  | { op: 'identity'; threadId: string }
  /** `origin`: o endereço da aplicação em que quem atende está, que é onde o portal também mora. */
  | { op: 'requestLink'; threadId: string; requestId: string; origin: string }
  | { op: 'requestCode'; threadId: string; requestId: string }
  | { op: 'identityRecords'; threadId: string }
  /** O e-mail não viaja: o servidor o lê do registro, que ele mesmo acha de novo pelo número. */
  | { op: 'inviteAndRequestLink'; threadId: string; requestId: string; origin: string; collection: string; recordId: string }
  /** Do escritório, com `portal.manage`. */
  | { op: 'identityLinks' }
  | { op: 'removeIdentityLink'; contactId: string }
  /** Do CONVIDADO, sobre ele mesmo: a permissão é o convite vivo. */
  | { op: 'previewLink' | 'confirmLink'; token: string }
  | { op: 'myIdentityLinks' }
  | { op: 'removeMyIdentityLink'; contactId: string }
);

export const CONVERSATION_GUEST_OPS: readonly ConversationRequest['op'][] = ['previewLink', 'confirmLink', 'myIdentityLinks', 'removeMyIdentityLink'];

export interface ConversationAgent {
  id: string;
  name: string;
}

export const isConversationRequestId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(value);
