import type {
  ConversationAddress,
  ConversationCredential,
  ConversationEvent,
  DownloadedConversationMedia,
  IConversationTransport,
  OutboundConversationContent,
  VerifiedConversationLine,
} from '../../../domain/repositories/IConversationTransport';
import { ConversationTransportError } from '../../../domain/repositories/IConversationTransport';
import type { ConversationChannelLink, ConversationDeliveryStatus, ConversationMediaKind } from '../../../domain/schema/conversation/conversation';

const GRAPH = 'https://graph.facebook.com/v27.0';
const TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** O token viaja no pedido do arquivo, e o endereço vem de uma resposta: só para estes ele é mandado. */
const MEDIA_HOSTS = ['.fbsbx.com', '.facebook.com', '.whatsapp.net'];

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
type Json = Record<string, unknown>;

const object = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const orNull = (value: unknown): string | null => text(value) || null;

const MEDIA_KINDS: readonly ConversationMediaKind[] = ['image', 'audio', 'video', 'document', 'sticker'];
/** Não são mensagens: a reação enfeita uma que já está aqui, e o aviso do sistema não é da pessoa. */
const IGNORED_TYPES = ['reaction', 'system'];

const STATUSES: Record<string, ConversationDeliveryStatus> = {
  sent: 'sent', delivered: 'delivered', read: 'read', played: 'read', failed: 'failed',
};

/** `OAuthException` 190: vencido, revogado ou ilegível. */
const INVALID_TOKEN_CODE = 190;
const ACCOUNT_SCOPE = 'whatsapp_business_management';

const timestampOf = (value: unknown): number => {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now();
};

const errorOf = (raw: Json): string => {
  const detail = text(object(raw.error_data).details) || text(raw.message) || text(raw.title);
  return raw.code === undefined ? detail : `${String(raw.code)}: ${detail}`;
};

const phoneOf = (value: unknown): string | null => {
  const digits = text(value).replace(/\D/g, '');
  return digits ? `+${digits}` : null;
};

const messageOf = (lineId: string, raw: Json, contacts: Json[]): ConversationEvent | null => {
  const type = text(raw.type);
  const externalId = text(raw.id);
  if (!externalId || IGNORED_TYPES.includes(type)) return null;
  const userId = orNull(raw.from_user_id);
  const from = text(raw.from);
  const contact = contacts.find((one) => (userId ? one.user_id === userId : one.wa_id === from)) ?? {};
  const address: ConversationAddress = { userId, phone: phoneOf(raw.from) ?? phoneOf(contact.wa_id) };
  if (!address.userId && !address.phone) return null;

  const mediaKind = MEDIA_KINDS.find((kind) => kind === type) ?? null;
  const media = object(raw[type]);
  const interactive = object(raw.interactive);
  const reply = object(interactive[text(interactive.type)]);
  const profile = object(contact.profile);
  const body = type === 'text' ? text(object(raw.text).body)
    : type === 'interactive' ? text(reply.title)
      : type === 'button' ? text(object(raw.button).text)
        : mediaKind ? text(media.caption) : '';
  const known = mediaKind !== null || ['text', 'interactive', 'button'].includes(type);

  return {
    kind: 'message',
    lineId,
    externalId,
    address,
    contactName: (text(profile.name) || text(profile.username)).slice(0, 200),
    sentAt: timestampOf(raw.timestamp),
    text: body,
    media: mediaKind && text(media.id)
      ? { kind: mediaKind, externalId: text(media.id), name: text(media.filename).slice(0, 200), contentType: text(media.mime_type) }
      : null,
    replyToExternalId: orNull(object(raw.context).id),
    choice: type === 'interactive' ? orNull(reply.id) : null,
    unsupported: known ? null : (type || 'unknown').slice(0, 40),
  };
};

const statusOf = (lineId: string, raw: Json): ConversationEvent | null => {
  const status = STATUSES[text(raw.status)];
  const externalId = text(raw.id);
  if (!status || !externalId) return null;
  const [failure] = list(raw.errors);
  return { kind: 'status', lineId, externalId, status, sentAt: timestampOf(raw.timestamp), error: failure ? errorOf(failure).slice(0, 500) : null };
};

/** A Cloud API da Meta, por HTTP e sem SDK. É o único arquivo que conhece o formato dela. */
export class WhatsAppCloudTransport implements IConversationTransport {
  constructor(private readonly fetcher: Fetcher = (input, init) => fetch(input, init)) {}

  parse(body: unknown): ConversationEvent[] {
    return list(object(body).entry)
      .flatMap((entry) => list(entry.changes))
      .filter((change) => change.field === 'messages')
      .flatMap((change) => {
        const value = object(change.value);
        const lineId = text(object(value.metadata).phone_number_id);
        const contacts = list(value.contacts);
        return [
          ...list(value.messages).map((raw) => messageOf(lineId, raw, contacts)),
          ...list(value.statuses).map((raw) => statusOf(lineId, raw)),
        ];
      })
      .filter((event): event is ConversationEvent => event !== null);
  }

  /** No Brasil o `wa_id` de muita linha vem sem o nono dígito, e o cadastro tem o número como se disca. */
  phoneForms(phone: string): string[] {
    const digits = phone.replace(/\D+/g, '');
    const brazil = /^(55\d{2})(9?)([6-9]\d{7})$/.exec(digits);
    return brazil ? [`${brazil[1]}${brazil[3]}`, `${brazil[1]}9${brazil[3]}`] : [digits];
  }

  async send(credential: ConversationCredential, to: ConversationAddress, content: OutboundConversationContent): Promise<{ externalId: string }> {
    const buttons = content.buttons ?? [];
    const response = await this.call(credential, `${credential.lineId}/messages`, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...(to.phone ? { to: to.phone } : { recipient: to.userId }),
      ...(content.replyToExternalId ? { context: { message_id: content.replyToExternalId } } : {}),
      ...(buttons.length > 0
        ? {
            type: 'interactive',
            interactive: {
              type: 'button',
              body: { text: content.text.slice(0, 1024) },
              action: { buttons: buttons.map(({ id, label }) => ({ type: 'reply', reply: { id, title: label.slice(0, 20) } })) },
            },
          }
        : { type: 'text', text: { body: content.text, preview_url: false } }),
    });
    const externalId = text(list(response.messages)[0]?.id);
    if (!externalId) throw new ConversationTransportError('no message id in the response');
    return { externalId };
  }

  async verify(credential: ConversationCredential, accountId: string): Promise<VerifiedConversationLine> {
    const line = await this.call(credential, credential.lineId);
    const displayPhone = orNull(line.display_phone_number);
    let accessTokenExpiresAt: number | null = null;
    try {
      const token = object((await this.call(credential, `debug_token?input_token=${encodeURIComponent(credential.accessToken)}`)).data);
      const seconds = Number(token.expires_at);
      accessTokenExpiresAt = seconds > 0 ? seconds * 1000 : null;
      return { displayPhone, accessTokenExpiresAt, link: await this.linkAccount(credential, token, accountId) };
    } catch (error) {
      // A linha respondeu, então a credencial serve para atender: não poder conferir o resto não a reprova.
      if (error instanceof ConversationTransportError) return { displayPhone, accessTokenExpiresAt, link: 'unchecked' };
      throw error;
    }
  }

  /**
   * A conta da linha não é um campo dela na Cloud API: vem do canal ou das que o token alcança. O token de usuário
   * do sistema com acesso a todas as contas dele volta SEM `target_ids`, e aí só o canal sabe dizer.
   */
  private async linkAccount(credential: ConversationCredential, token: Json, accountId: string): Promise<ConversationChannelLink> {
    const appId = text(token.app_id);
    const reach = list(token.granular_scopes).find((one) => one.scope === ACCOUNT_SCOPE)?.target_ids;
    const accounts = (accountId ? [accountId] : Array.isArray(reach) ? reach : []).map(String).filter((id) => /^\d+$/.test(id)).slice(0, 20);
    if (!appId) return 'unchecked';
    if (accounts.length === 0) return 'account-needed';
    for (const account of accounts) {
      const lines = list((await this.call(credential, `${account}/phone_numbers?fields=id&limit=100`)).data);
      if (!lines.some((one) => one.id === credential.lineId)) continue;
      const apps = list((await this.call(credential, `${account}/subscribed_apps`)).data);
      if (apps.some((one) => object(one.whatsapp_business_api_data).id === appId)) return 'linked';
      return (await this.call(credential, `${account}/subscribed_apps`, {})).success === true ? 'created' : 'unchecked';
    }
    return 'unchecked';
  }

  async download(credential: ConversationCredential, mediaId: string, maxBytes: number): Promise<DownloadedConversationMedia> {
    const headers = { Authorization: `Bearer ${credential.accessToken}` };
    const lookup = await this.fetcher(`${GRAPH}/${encodeURIComponent(mediaId)}?phone_number_id=${credential.lineId}`, {
      method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!lookup.ok) return this.refusedDownload(lookup.status);
    const found = object(await lookup.json());
    if (Number(found.file_size) > maxBytes) return { state: 'too-large' };

    const url = URL.canParse(text(found.url)) ? new URL(text(found.url)) : null;
    if (url?.protocol !== 'https:' || !MEDIA_HOSTS.some((host) => url.hostname.endsWith(host))) return { state: 'unavailable' };
    const file = await this.fetcher(url.toString(), { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!file.ok) return this.refusedDownload(file.status);
    if (Number(file.headers.get('content-length')) > maxBytes) return { state: 'too-large' };
    const data = Buffer.from(await file.arrayBuffer());
    if (data.length > maxBytes) return { state: 'too-large' };
    return { state: 'stored', data, contentType: text(found.mime_type) || (file.headers.get('content-type') ?? '') };
  }

  /** O arquivo que venceu não volta. O resto — credencial trocada inclusive — pode dar certo na reentrega. */
  private refusedDownload(status: number): DownloadedConversationMedia {
    if (status === 400 || status === 404 || status === 410) return { state: 'unavailable' };
    throw new ConversationTransportError(`media download failed: HTTP ${status}`, status === 401);
  }

  private async call(credential: ConversationCredential, path: string, body?: Json): Promise<Json> {
    let response: Response;
    try {
      response = await this.fetcher(`${GRAPH}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${credential.accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ConversationTransportError(error instanceof Error ? error.message : String(error));
    }
    const parsed = object(await response.json().catch(() => ({})));
    if (!response.ok) {
      const failure = object(parsed.error);
      throw new ConversationTransportError(
        errorOf(failure).slice(0, 500) || `HTTP ${response.status}`, response.status === 401 || failure.code === INVALID_TOKEN_CODE,
      );
    }
    return parsed;
  }
}
