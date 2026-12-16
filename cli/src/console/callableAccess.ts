/**
 * Uma callable no ar não é o mesmo que uma callable alcançável. O deploy concede a `allUsers` o papel
 * `roles/run.invoker` em cada uma, mas a concessão pode ser RECUSADA — é o que uma política de
 * Domain Restricted Sharing faz — e o `firebase deploy` termina com sucesso mesmo assim.
 *
 * O resultado é a pior forma de defeito: a aplicação abre, o login funciona, e toda chamada ao
 * servidor falha no navegador como se fosse CORS. Parece problema de front, e manda procurar no lugar
 * errado; o 403 do Cloud Run não carrega cabeçalho de CORS, e é só isso que o navegador reporta.
 *
 * A verificação tem duas partes, porque só uma delas varia de callable para callable. A CONCESSÃO varia,
 * e é lida de todas na API do Cloud Run, que responde sem ligar instância. O endereço da região e o
 * cabeçalho de CORS saem do mesmo código para todas, e UM preflight de verdade, de amostra, os prova.
 *
 * Até a #152 o preflight ia para todas, ao mesmo tempo. Cada um ligava uma instância de 1 vCPU que fica
 * de pé uns 15 minutos: num projeto com a cota padrão de 20 vCPU, a conferência do fim de um deploy que
 * deu certo deixava a produção sem CPU. Conferir em grupos não resolveria — as instâncias se acumulam.
 */
import { CPU_QUOTA_EXHAUSTED } from './cpuQuota.js';
import { authorizedFetch } from './firestoreRest.js';
import type { Gcloud } from './sessionSigning.js';

/**
 * `quota`: a function existe e é alcançável, mas o Cloud Run não conseguiu instância para ela porque a
 * cota de CPU da região está esgotada. Era contada como "não deu para confirmar", e a mensagem mandava
 * repetir a conferência — 61 de 62 callables assim numa instalação, sem nenhuma palavra sobre a cota.
 *
 * `unread`: a concessão não pôde ser lida. Não é `unknown`, que é a resposta estranha de uma chamada: aqui
 * ninguém chamou, e o que falta é permissão de quem roda o Console.
 */
export type CallableAccess = 'reachable' | 'blocked' | 'missing' | 'quota' | 'unread' | 'unknown';

export interface CallableCheck {
  name: string;
  access: CallableAccess;
  status: number | null;
}

export interface CallableProbeOptions {
  projectId: string;
  region: string;
  origin: string;
}

const PROBE_TIMEOUT_MS = 10_000;

/** O host é por REGIÃO: fora da região do pacote, a callable simplesmente não existe neste endereço. */
export const callableEndpoint = (region: string, projectId: string, name: string): string =>
  `https://${region}-${projectId}.cloudfunctions.net/${name}`;

/**
 * Uma function de 2ª geração é um serviço do Cloud Run, e lá ela aparece com o nome em MINÚSCULAS
 * (`getUserInfo` → `getuserinfo`). Errar isso devolve "service not found", que parece indicar que a
 * function não subiu.
 */
export const invokerGrantArgs = (region: string, projectId: string, name: string): string[] => [
  'run', 'services', 'add-iam-policy-binding', name.toLowerCase(),
  `--region=${region}`, `--project=${projectId}`, '--member=allUsers', '--role=roles/run.invoker',
];

export const invokerGrantCommand = (region: string, projectId: string, name: string): string =>
  ['gcloud', ...invokerGrantArgs(region, projectId, name)].join(' ');

/**
 * O 403 é a assinatura do IAM negando a invocação: o Cloud Run responde antes de a function existir
 * para o mundo, e sem cabeçalho de CORS. Um 2xx sem `access-control-allow-origin` não conta como
 * alcançável — é exatamente o caso em que o navegador recusa a resposta que o `curl` aceitaria.
 */
export const accessFromPreflight = (status: number, allowOrigin: string | null, body = ''): CallableAccess => {
  if (status === 403) return 'blocked';
  if (status === 404) return 'missing';
  if (status === 429 || (status >= 500 && CPU_QUOTA_EXHAUSTED.test(body))) return 'quota';
  if (status >= 200 && status < 300) return allowOrigin === null ? 'unknown' : 'reachable';
  return 'unknown';
};

export const probeCallable = async (name: string, options: CallableProbeOptions): Promise<CallableCheck> => {
  try {
    const response = await fetch(callableEndpoint(options.region, options.projectId, name), {
      method: 'OPTIONS',
      headers: {
        Origin: options.origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });

    // O corpo só é lido no erro: é ali que o Cloud Run diz que faltou instância.
    const body = response.status >= 400 ? await response.text().catch(() => '') : '';
    return {
      name,
      access: accessFromPreflight(response.status, response.headers.get('access-control-allow-origin'), body),
      status: response.status,
    };
  } catch {
    // Rede indisponível não é veredito: quem instala pode estar atrás de proxy, e acusar bloqueio
    // aqui mandaria mexer em IAM que está correto.
    return { name, access: 'unknown', status: null };
  }
};

const RUN_ADMIN = 'https://run.googleapis.com/v2';
const READ_TIMEOUT_MS = 15_000;
/** Quantas leituras por vez: folga contra a cota da API, e 62 callables em poucos segundos. */
const READS_AT_ONCE = 8;

export const runServiceUrl = (region: string, projectId: string, name: string): string =>
  `${RUN_ADMIN}/projects/${projectId}/locations/${region}/services/${name.toLowerCase()}`;

/**
 * Se a política deixa QUALQUER UM invocar. `allAuthenticatedUsers` não serve: o navegador manda o token do
 * Firebase, que o IAM não reconhece. Concessão com condição também não: ela vale só para parte das chamadas.
 */
export const invocationIsPublic = (policy: unknown): boolean => {
  if (typeof policy !== 'object' || policy === null) return false;
  const bindings = (policy as { bindings?: unknown }).bindings;
  if (!Array.isArray(bindings)) return false;
  return (bindings as { role?: unknown; members?: unknown; condition?: unknown }[]).some((binding) =>
    binding.role === 'roles/run.invoker'
    && binding.condition === undefined
    && Array.isArray(binding.members)
    && binding.members.includes('allUsers'));
};

type ApiRead = (url: string) => Promise<Response>;

/**
 * A política sem `allUsers` não basta para acusar: o Cloud Run responde 200, com a política vazia, para um
 * serviço que NÃO EXISTE, e um serviço pode ter a conferência de invocação desligada. Só nesse caso, que é
 * o raro, o próprio serviço é lido.
 */
const readAccess = async (name: string, options: CallableProbeOptions, read: ApiRead): Promise<CallableCheck> => {
  const url = runServiceUrl(options.region, options.projectId, name);
  try {
    const policy = await read(`${url}:getIamPolicy`);
    if (policy.status === 404) return { name, access: 'missing', status: 404 };
    if (!policy.ok) return { name, access: 'unread', status: policy.status };
    if (invocationIsPublic(await policy.json())) return { name, access: 'reachable', status: policy.status };

    const service = await read(url);
    if (service.status === 404) return { name, access: 'missing', status: 404 };
    if (!service.ok) return { name, access: 'unread', status: service.status };
    const open = (await service.json() as { invokerIamDisabled?: unknown }).invokerIamDisabled === true;
    return { name, access: open ? 'reachable' : 'blocked', status: service.status };
  } catch {
    return { name, access: 'unread', status: null };
  }
};

/** A concessão de cada callable, na ordem pedida, sem chamar nenhuma. */
export const readCallableAccess = async (
  names: string[],
  options: CallableProbeOptions,
  read: ApiRead = (url) => authorizedFetch(options.projectId, url, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
): Promise<CallableCheck[]> => {
  const checks: CallableCheck[] = [];
  for (let start = 0; start < names.length; start += READS_AT_ONCE) {
    const group = names.slice(start, start + READS_AT_ONCE);
    checks.push(...await Promise.all(group.map((name) => readAccess(name, options, read))));
  }
  return checks;
};

/**
 * A política da organização que decide se `allUsers` pode receber papel no IAM
 * (`iam.allowedPolicyMemberDomains`), lida com `--effective`: a que vale de fato no projeto.
 *
 * `open`: nada restringe — sem política, ou `allValues: ALLOW`. `restricted`: uma lista de domínios
 * permitidos, ou `DENY`; é o Domain Restricted Sharing, e conceder seria recusado. `unknown`: a resposta
 * não deu para ler.
 */
export type InvokerPolicy = 'open' | 'restricted' | 'unknown';

export const ORG_POLICY_CONSTRAINT = 'iam.allowedPolicyMemberDomains';

export const invokerPolicyFrom = (describeJson: string): InvokerPolicy => {
  try {
    const parsed = JSON.parse(describeJson) as { listPolicy?: { allValues?: unknown; allowedValues?: unknown; deniedValues?: unknown } };
    const list = parsed.listPolicy;
    if (list === undefined) return 'open';
    if (list.allValues === 'ALLOW') return 'open';
    if (list.allValues === 'DENY') return 'restricted';
    const has = (values: unknown): boolean => Array.isArray(values) && values.length > 0;
    return has(list.allowedValues) || has(list.deniedValues) ? 'restricted' : 'open';
  } catch {
    return 'unknown';
  }
};

export const readInvokerPolicy = async (projectId: string, gcloud: Gcloud): Promise<InvokerPolicy> => {
  const result = await gcloud([
    'resource-manager', 'org-policies', 'describe', ORG_POLICY_CONSTRAINT,
    `--project=${projectId}`, '--effective', '--format=json',
  ]);
  return result.code === 0 ? invokerPolicyFrom(result.stdout) : 'unknown';
};

export interface CallableSettlement {
  /** O estado final de cada callable, depois da concessão quando houve. */
  checks: CallableCheck[];
  /** As que recusavam e passaram a aceitar com a concessão feita aqui. */
  granted: string[];
  /** A política lida; `null` quando nenhuma recusava e não houve o que perguntar. */
  policy: InvokerPolicy | null;
  /** A única chamada de verdade; `null` quando nenhuma podia responder. */
  sample: string | null;
}

export interface SettleDependencies {
  gcloud: Gcloud;
  read?: (names: string[], options: CallableProbeOptions) => Promise<CallableCheck[]>;
  probe?: (name: string, options: CallableProbeOptions) => Promise<CallableCheck>;
  wait?: (seconds: number) => Promise<void>;
}

/** O IAM leva segundos para valer; a amostra recusada é repetida antes de desistir. */
const GRANT_CHECKS = 4;
const GRANT_PAUSE_SECONDS = 5;

/** A amostra de preferência: pequena, com CORS, e presente em toda instalação — a primeira da lista pode ser um endpoint sem CORS. */
export const PREFERRED_SAMPLE = 'getUserInfo';

/**
 * A callable a chamar de verdade. Uma recém-concedida vem antes, porque prova também que a concessão pegou;
 * a que recusa ou não existe nunca, porque a resposta já é conhecida.
 */
export const sampleOf = (checks: CallableCheck[], granted: string[]): string | null => {
  if (granted.length > 0) return granted[0];
  const reachable = checks.filter((check) => check.access === 'reachable');
  const candidates = reachable.length > 0 ? reachable : checks.filter((check) => check.access === 'unread');
  return (candidates.find((check) => check.name === PREFERRED_SAMPLE) ?? candidates[0])?.name ?? null;
};

/**
 * Confere as callables e, se alguma recusa e a política da organização permite, faz o que o Firebase faz
 * ao CRIAR uma function: concede `roles/run.invoker` a `allUsers`.
 *
 * O Firebase só concede na criação. Uma callable que nasceu como casca (#140), ou cuja concessão se
 * perdeu, fica recusando para sempre com o deploy em sucesso, e a dica antiga culpava uma política da
 * organização que nem existia. Com a política lida, o Console sabe qual dos dois é: se ela permite, ele
 * concede; se restringe, a mensagem de antes é a verdade e continua sendo dita.
 *
 * Chama NO MÁXIMO uma callable, quantas quer que sejam (#152).
 */
export const settleCallables = async (
  names: string[],
  options: CallableProbeOptions,
  dependencies: SettleDependencies,
): Promise<CallableSettlement> => {
  const read = dependencies.read ?? readCallableAccess;
  const probe = dependencies.probe ?? probeCallable;
  const wait = dependencies.wait ?? ((seconds: number) => new Promise<void>((done) => { setTimeout(done, seconds * 1000); }));

  const latest = new Map((await read(names, options)).map((check) => [check.name, check]));
  const blocked = names.filter((name) => latest.get(name)?.access === 'blocked');
  let policy = blocked.length === 0 ? null : await readInvokerPolicy(options.projectId, dependencies.gcloud);

  const attempted: string[] = [];
  if (policy === 'open') {
    for (const name of blocked) {
      const result = await dependencies.gcloud([...invokerGrantArgs(options.region, options.projectId, name), '--quiet', '--format=none']);
      if (result.code !== 0) continue;
      attempted.push(name);
      latest.set(name, { name, access: 'reachable', status: null });
    }
  }

  const sample = sampleOf([...latest.values()], attempted);
  if (sample !== null) {
    let answer = await probe(sample, options);
    // Um 403 não liga instância: repetir a amostra recusada não custa CPU.
    for (let round = 1; round < GRANT_CHECKS && answer.access === 'blocked'; round += 1) {
      await wait(GRANT_PAUSE_SECONDS);
      answer = await probe(sample, options);
    }
    latest.set(sample, answer);
    // A recusa que só a chamada mostrou: o relatório precisa da política para dizer o motivo certo.
    if (answer.access === 'blocked' && policy === null) policy = await readInvokerPolicy(options.projectId, dependencies.gcloud);
  }

  return {
    checks: names.map((name) => latest.get(name) as CallableCheck),
    granted: attempted.filter((name) => latest.get(name)?.access !== 'blocked'),
    policy,
    sample,
  };
};
