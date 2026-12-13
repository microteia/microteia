import { captureOrThrow } from '../shared/run.js';

/**
 * Leitura e escrita de documento pela REST do Firestore.
 *
 * Por que existe: o `provision` precisa saber o que o escritório INSTALOU, e isso só está no banco do
 * escritório. O `firebase` não tem comando para ler nem gravar um documento, então o caminho é a API
 * com o token de quem está na máquina.
 *
 * O Console continua sem autenticação própria e sem ver credencial: o token vem do `gcloud`, que já é
 * requisito de quem instala (é ele que cria o App Engine). Nada é guardado — o token é pedido a cada
 * execução e vive só na memória do processo.
 */
const HOST = 'https://firestore.googleapis.com/v1';
const GCLOUD_BIN = 'gcloud';

export interface FirestoreDocument {
  name: string;
  fields: Record<string, unknown>;
}

/**
 * Quanto um token pedido ao `gcloud` é reaproveitado. Ele vale cerca de uma hora, e o Console o guardava
 * pelo processo inteiro: um `provision` que passou da hora por causa de repetições de deploy subiu as
 * functions e falhou com 401 justamente ao gravar que elas estavam no ar (#142). 45 minutos deixam folga
 * para o relógio da máquina e para o token que o `gcloud` já entregou meio gasto.
 */
export const TOKEN_REUSE_MS = 45 * 60 * 1000;

export interface TokenCache {
  get: () => Promise<string>;
  /** Esquece o token guardado: o próximo `get` pede outro ao `gcloud`. */
  forget: () => void;
}

/** A memória do token, com o relógio e o `gcloud` injetáveis — é o que deixa o teste andar 45 minutos. */
export const makeTokenCache = (
  fetchToken: () => Promise<string>,
  now: () => number = Date.now,
): TokenCache => {
  let cached: { value: string; obtainedAt: number } | null = null;
  return {
    get: async () => {
      if (cached !== null && now() - cached.obtainedAt < TOKEN_REUSE_MS) return cached.value;
      const value = await fetchToken();
      cached = { value, obtainedAt: now() };
      return value;
    },
    forget: () => { cached = null; },
  };
};

const printAccessToken = async (): Promise<string> => {
  let token: string;
  try {
    token = (await captureOrThrow(GCLOUD_BIN, ['auth', 'print-access-token'])).trim();
  } catch {
    throw new Error(
      'Could not get a Google access token. Sign in once with: gcloud auth login\n'
      + '  (the Console never stores credentials — it asks gcloud every time)',
    );
  }
  if (token === '') throw new Error('gcloud returned an empty access token. Run: gcloud auth login');
  return token;
};

const tokens = makeTokenCache(printAccessToken);

export const accessToken = (): Promise<string> => tokens.get();

/**
 * Uma chamada às APIs do Google com o token de quem está na máquina, e UMA nova tentativa num 401.
 *
 * A renovação por tempo cobre o caso comum; o 401 cobre o resto — o token revogado, a conta trocada no
 * `gcloud` no meio do comando, o relógio da máquina adiantado. Uma vez só: o segundo 401 é a resposta
 * de verdade, e quem chama sabe dizer o que ela significa.
 *
 * `X-Goog-User-Project` diz de qual projeto é a cota. Sem ele, uma credencial de usuário é recusada
 * com uma mensagem sobre "quota project" que não menciona o que fazer.
 */
export const authorizedFetch = async (
  projectId: string,
  url: string | URL,
  init: { method?: string; body?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
  cache: TokenCache = tokens,
  fetcher: typeof fetch = fetch,
): Promise<Response> => {
  const attempt = async (): Promise<Response> => fetcher(url, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${await cache.get()}`, 'x-goog-user-project': projectId },
  });
  const first = await attempt();
  if (first.status !== 401) return first;
  cache.forget();
  return attempt();
};

/**
 * A conta do `gcloud` que está agindo — é quem fica registrado como tendo aprovado o código de uma
 * extensão. Vazio vira "unknown" em vez de recusa: a aprovação já aconteceu, e perdê-la por não saber
 * dizer o nome seria pior que gravá-la sem ele.
 */
export const activeAccount = async (): Promise<string> => {
  try {
    const account = (await captureOrThrow(GCLOUD_BIN, ['config', 'get-value', 'account'])).trim();
    return account === '' || account === '(unset)' ? 'unknown' : account;
  } catch {
    return 'unknown';
  }
};

const request = async (
  projectId: string,
  path: string,
  init: { method: string; body?: unknown; query?: Record<string, string | string[]>; allowMissing?: boolean } = { method: 'GET' },
): Promise<Record<string, unknown> | null> => {
  const url = new URL(`${HOST}/projects/${projectId}/databases/(default)/documents${path}`);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, item);
  }

  const response = await authorizedFetch(projectId, url, {
    method: init.method,
    ...(init.body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) }),
  });

  const text = await response.text();
  // Documento que ainda não existe é resposta, não falha, para quem pediu assim: é o caso de todo
  // documento que o Console escreve pela primeira vez num projeto que nunca o recebeu.
  if (response.status === 404 && init.allowMissing === true) return null;
  if (!response.ok) {
    const detail = text.slice(0, 400);
    if (response.status === 403) {
      throw new Error(
        `Firestore refused the request for ${projectId} (403). The signed-in gcloud account needs `
        + `access to the project's database.\n  ${detail}`,
      );
    }
    throw new Error(`Firestore answered ${response.status} for ${path}.\n  ${detail}`);
  }

  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
};

/** Um valor tipado da REST virando valor de JavaScript. Timestamp vira string ISO, que é o que basta. */
export const decodeValue = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return undefined;
  const typed = value as Record<string, unknown>;
  if ('stringValue' in typed) return typed.stringValue;
  if ('booleanValue' in typed) return typed.booleanValue;
  if ('integerValue' in typed) return Number(typed.integerValue);
  if ('doubleValue' in typed) return typed.doubleValue;
  if ('timestampValue' in typed) return typed.timestampValue;
  if ('nullValue' in typed) return null;
  if ('arrayValue' in typed) {
    const values = (typed.arrayValue as { values?: unknown[] } | undefined)?.values ?? [];
    return values.map(decodeValue);
  }
  if ('mapValue' in typed) return decodeFields((typed.mapValue as { fields?: Record<string, unknown> })?.fields ?? {});
  return undefined;
};

export const decodeFields = (fields: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));

/**
 * Os documentos de uma coleção, seguindo a paginação até o fim.
 *
 * Sem máscara de campo, e de propósito: mascarar um caminho aninhado (`package.manifest`) funciona até
 * uma versão da API discordar da forma, e o sintoma seria uma extensão sumindo do provisionamento sem
 * erro. Documento de extensão é grande, mas são poucos por escritório, e isto roda uma vez por comando.
 */
export const listDocuments = async (
  projectId: string,
  path: string,
): Promise<FirestoreDocument[]> => {
  const documents: FirestoreDocument[] = [];
  let pageToken: string | undefined;

  do {
    const page = await request(projectId, path, {
      method: 'GET',
      query: { pageSize: '300', ...(pageToken === undefined ? {} : { pageToken }) },
    });
    for (const entry of (page?.documents as FirestoreDocument[] | undefined) ?? []) {
      documents.push({ name: entry.name, fields: entry.fields ?? {} });
    }
    pageToken = page?.nextPageToken as string | undefined;
  } while (pageToken !== undefined);

  return documents;
};

/** Os campos de UM documento, decodificados — `null` quando ele não existe. */
export const getDocument = async (
  projectId: string,
  path: string,
): Promise<Record<string, unknown> | null> => {
  const document = await request(projectId, path, { method: 'GET', allowMissing: true });
  if (document === null) return null;
  return decodeFields((document.fields as Record<string, unknown> | undefined) ?? {});
};

export const documentId = (document: FirestoreDocument): string =>
  document.name.slice(document.name.lastIndexOf('/') + 1);

/** Um valor com o tipo que a REST espera, montado por quem sabe o que o campo é. */
export type FirestoreTypedValue =
  | { stringValue: string }
  | { timestampValue: string }
  | { integerValue: string }
  | { arrayValue: { values: FirestoreTypedValue[] } }
  | { mapValue: { fields: Record<string, FirestoreTypedValue> } }
  | { nullValue: null };

export const asString =(value: string): FirestoreTypedValue => ({ stringValue: value });

/**
 * Inteiro como INTEIRO. A REST o transporta em string — é assim que ela representa um int64 sem perder
 * precisão em JSON —, mas o campo gravado é numérico, e é isso que faz o outro lado do produto poder
 * compará-lo em vez de tentar convertê-lo.
 */
export const asInteger = (value: number): FirestoreTypedValue => ({ integerValue: String(value) });

export const asArray = (values: FirestoreTypedValue[]): FirestoreTypedValue => ({ arrayValue: { values } });

export const asMap = (fields: Record<string, FirestoreTypedValue>): FirestoreTypedValue =>
  ({ mapValue: { fields } });

/**
 * Data como DATA, e não como texto que se parece com uma.
 *
 * O tipo do valor gravado é escolhido aqui e lido do outro lado do produto, meses depois, por quem não
 * viu esta linha. Gravar uma data como `stringValue` custou um botão que não funcionava: a tela lia o
 * texto, exibia certo, e só falhava ao gravar de volta. O `timestampValue` fecha essa porta — e é
 * também o que permite ordenar e comparar o campo no banco. A REST exige RFC 3339 em UTC, que é
 * exatamente o que `toISOString` devolve.
 */
/** O campo continua no documento, valendo nulo — é o que o lado do kernel lê como "nada a dizer". */
export const asNull = (): FirestoreTypedValue => ({ nullValue: null });

export const asTimestamp =(value: Date): FirestoreTypedValue => ({ timestampValue: value.toISOString() });

/**
 * Grava UM campo de mapa, com `updateMask` — o resto do documento não é tocado. É o que permite o
 * Console carimbar o estado sem conhecer (nem arriscar reescrever) o pacote inteiro que vive ao lado.
 */
export const patchMapField = async (
  projectId: string,
  path: string,
  field: string,
  entries: Record<string, FirestoreTypedValue>,
): Promise<void> => {
  await request(projectId, path, {
    method: 'PATCH',
    query: { 'updateMask.fieldPaths': field },
    body: { fields: { [field]: { mapValue: { fields: entries } } } },
  });
};

/**
 * Grava um documento inteiro, com `updateMask` listando cada campo escrito.
 *
 * A máscara é explícita e não omitida de propósito: sem ela o comportamento de um PATCH depende de o
 * documento existir, e o que se quer aqui é convergência — o que é escrito passa a valer, e nada de uma
 * execução anterior sobra. Como todos os campos são escritos a cada vez, a máscara completa é também o
 * que apaga o que deixou de ser verdade.
 */
export const patchFields = async (
  projectId: string,
  path: string,
  fields: Record<string, FirestoreTypedValue>,
): Promise<void> => {
  await request(projectId, path, {
    method: 'PATCH',
    query: { 'updateMask.fieldPaths': Object.keys(fields) },
    body: { fields },
  });
};
