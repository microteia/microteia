/**
 * Uma callable no ar não é o mesmo que uma callable alcançável. O deploy concede a `allUsers` o papel
 * `roles/run.invoker` em cada uma, mas a concessão pode ser RECUSADA — é o que uma política de
 * Domain Restricted Sharing faz — e o `firebase deploy` termina com sucesso mesmo assim.
 *
 * O resultado é a pior forma de defeito: a aplicação abre, o login funciona, e toda chamada ao
 * servidor falha no navegador como se fosse CORS. Parece problema de front, e manda procurar no lugar
 * errado; o 403 do Cloud Run não carrega cabeçalho de CORS, e é só isso que o navegador reporta.
 *
 * Por isso a verificação é feita de fora, pelo mesmo caminho que o navegador usa: um preflight de
 * verdade contra o endpoint da região. É a única prova que vale, porque é a única que reproduz a
 * chamada que falharia.
 */
import { CPU_QUOTA_EXHAUSTED } from './cpuQuota.js';
import type { Gcloud } from './sessionSigning.js';

/**
 * `quota`: a function existe e é alcançável, mas o Cloud Run não conseguiu instância para ela porque a
 * cota de CPU da região está esgotada. Era contada como "não deu para confirmar", e a mensagem mandava
 * repetir a conferência — 61 de 62 callables assim numa instalação, sem nenhuma palavra sobre a cota.
 */
export type CallableAccess = 'reachable' | 'blocked' | 'missing' | 'quota' | 'unknown';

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

const probe = async (name: string, options: CallableProbeOptions): Promise<CallableCheck> => {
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

export const checkCallables = (
  names: string[],
  options: CallableProbeOptions,
): Promise<CallableCheck[]> => Promise.all(names.map((name) => probe(name, options)));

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
  /** As que recusavam e passaram a responder com a concessão feita aqui. */
  granted: string[];
  /** A política lida; `null` quando nenhuma recusava e não houve o que perguntar. */
  policy: InvokerPolicy | null;
}

export interface SettleDependencies {
  gcloud: Gcloud;
  probe?: (names: string[], options: CallableProbeOptions) => Promise<CallableCheck[]>;
  wait?: (seconds: number) => Promise<void>;
}

/** O IAM leva segundos para valer; a conferência é repetida antes de desistir. */
const GRANT_CHECKS = 4;
const GRANT_PAUSE_SECONDS = 5;

/**
 * Confere as callables e, se alguma recusa (403) e a política da organização permite, faz o que o
 * Firebase faz ao CRIAR uma function: concede `roles/run.invoker` a `allUsers`.
 *
 * O Firebase só concede na criação. Uma callable que nasceu como casca (#140), ou cuja concessão se
 * perdeu, fica recusando para sempre com o deploy em sucesso, e a dica antiga culpava uma política da
 * organização que nem existia. Com a política lida, o Console sabe qual dos dois é: se ela permite, ele
 * concede e confere de novo; se restringe, a mensagem de antes é a verdade e continua sendo dita.
 */
export const settleCallables = async (
  names: string[],
  options: CallableProbeOptions,
  dependencies: SettleDependencies,
): Promise<CallableSettlement> => {
  const probeAll = dependencies.probe ?? checkCallables;
  const wait = dependencies.wait ?? ((seconds: number) => new Promise<void>((done) => { setTimeout(done, seconds * 1000); }));
  const checks = await probeAll(names, options);
  const blocked = checks.filter((check) => check.access === 'blocked').map((check) => check.name);
  if (blocked.length === 0) return { checks, granted: [], policy: null };

  const policy = await readInvokerPolicy(options.projectId, dependencies.gcloud);
  if (policy !== 'open') return { checks, granted: [], policy };

  const attempted: string[] = [];
  for (const name of blocked) {
    const result = await dependencies.gcloud([...invokerGrantArgs(options.region, options.projectId, name), '--quiet', '--format=none']);
    if (result.code === 0) attempted.push(name);
  }

  const latest = new Map(checks.map((check) => [check.name, check]));
  let waiting = attempted;
  for (let round = 0; round < GRANT_CHECKS && waiting.length > 0; round += 1) {
    await wait(GRANT_PAUSE_SECONDS);
    for (const check of await probeAll(waiting, options)) latest.set(check.name, check);
    waiting = waiting.filter((name) => latest.get(name)?.access === 'blocked');
  }

  return {
    checks: names.map((name) => latest.get(name) as CallableCheck),
    granted: attempted.filter((name) => latest.get(name)?.access !== 'blocked'),
    policy,
  };
};
