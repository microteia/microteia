import { join, resolve } from 'node:path';
import { hasFlag, requiredFlag } from '../shared/args.js';
import type { ParsedArgs } from '../shared/args.js';
import { blank, bullets, heading, info, success, warn } from '../shared/ui.js';
import { accessToken } from './firestoreRest.js';
import { ENVIRONMENT_FILE, readEnvironment } from './environment.js';

/**
 * Alertas da instalação (#137): o e-mail que avisa o operador quando o backend falha sem ninguém olhar a
 * tela — a ocorrência que o relógio desistiu, a function morta por memória.
 *
 * O Console não conhece nome de sinal nem de function. A política de sinais casa QUALQUER
 * `jsonPayload.microteiaSignal` (ver `operationalSignals.ts` no kernel), então um sinal novo num upgrade
 * já é coberto sem política nova; o `manifest.signals` serve só para dizer, na documentação da política,
 * o que o kernel instalado emite. A de memória casa a linha que o próprio Cloud Run escreve — conferida
 * nos logs de produção em 10/12/2026, em functions que não eram só o relógio, e por isso vale para o
 * projeto inteiro.
 *
 * O limite de leituras do Firestore (#132) é o único que depende de um número do escritório, e por isso
 * só existe quando `alerts.reads` é declarado: o que é muito para uma instalação é o dia normal de outra.
 *
 * O que a Microteia cria leva `microteia-managed`; o que o escritório criou à mão nunca é lido como
 * nosso, e por isso nunca é alterado nem apagado. A falha (permissão, API desligada) vira aviso com o
 * papel que falta e não derruba o deploy: alerta é vigilância, e a instalação funciona sem ele.
 */

export const MANAGED_LABEL = 'microteia-managed';
export const ALERT_LABEL = 'microteia-alert';

/** O sinal que `test-alerts` escreve. É do Console, e não do kernel: não está em `OPERATIONAL_SIGNALS`. */
export const TEST_SIGNAL = 'console.alerts.test';

/** O campo do kernel. Repetido aqui porque o Console é publicado sem o `functions/src` — ver o teste. */
export const SIGNAL_FIELD = 'microteiaSignal';

export const SIGNALS_FILTER = `severity>=ERROR AND jsonPayload.${SIGNAL_FIELD}:*`;

export const MEMORY_FILTER = 'resource.type="cloud_run_revision"'
  + ' AND log_id("run.googleapis.com/varlog/system")'
  + ' AND severity>=ERROR AND textPayload:"Memory limit of"';

const MONITORING = 'https://monitoring.googleapis.com/v3';
const LOGGING = 'https://logging.googleapis.com/v2';

export const MONITORING_ROLE = 'roles/monitoring.editor';
export const LOG_WRITER_ROLE = 'roles/logging.logWriter';

export interface NotificationChannel {
  name?: string;
  type: string;
  displayName: string;
  labels: Record<string, string>;
  userLabels?: Record<string, string>;
  enabled?: boolean;
}

export interface AlertPolicy {
  name?: string;
  displayName: string;
  documentation: { content: string; mimeType: string };
  userLabels: Record<string, string>;
  conditions: Array<{
    name?: string;
    displayName: string;
    conditionMatchedLog?: { filter: string; labelExtractors: Record<string, string> };
    conditionThreshold?: {
      filter: string;
      comparison: string;
      thresholdValue: number;
      duration: string;
      aggregations: Array<{ alignmentPeriod: string; perSeriesAligner: string; crossSeriesReducer: string; groupByFields: string[] }>;
      trigger: { count: number };
      evaluationMissingData?: string;
    };
  }>;
  combiner: string;
  enabled: boolean;
  severity: string;
  /** `notificationRateLimit` só existe na política de LOG; na de métrica o Cloud Monitoring não o aplica. */
  alertStrategy: { notificationRateLimit?: { period: string }; autoClose: string };
  notificationChannels: string[];
}

const isManaged = (labels: Record<string, string> | undefined): boolean => labels?.[MANAGED_LABEL] === 'true';

/**
 * Os endereços de `alerts.email`. Recusa o que não parece e-mail com o valor na mensagem: a recusa vem
 * antes de qualquer chamada, e um canal criado para um endereço errado só falharia em silêncio.
 */
export const alertEmails = (raw: string | null): string[] => {
  if (raw === null) return [];
  const emails = [...new Set(raw.split(',').map((item) => item.trim().toLowerCase()).filter((item) => item !== ''))];
  const invalid = emails.filter((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  if (invalid.length > 0) {
    throw new Error(`alerts.email in ${ENVIRONMENT_FILE} is not a list of e-mail addresses: ${invalid.join(', ')}`);
  }
  return emails;
};

export const desiredChannel = (email: string): NotificationChannel => ({
  type: 'email',
  displayName: `Microteia alerts — ${email}`,
  labels: { email_address: email },
  userLabels: { [MANAGED_LABEL]: 'true' },
  enabled: true,
});

const signalsDocumentation = (signals: readonly string[] | undefined): string => [
  'A Microteia function of this project reported an **operational signal**: something the operator has',
  'to know about, that happened while nobody was looking at the screen. The `signal` label says which.',
  '',
  signals === undefined || signals.length === 0
    ? 'The platform version deployed here declares no signals yet.'
    : `Signals the deployed platform version emits: ${signals.map((signal) => `\`${signal}\``).join(', ')}.`,
  `\`${TEST_SIGNAL}\` is the test sent by \`microteia test-alerts\`.`,
  '',
  '- `workflow.clock.given-up` — the server clock gave up a scheduled or date automation after repeated',
  '  failures. Open the automation (the `definition` label) in the application: its "Server clock" block',
  '  shows the attempts and the last failure. The occurrence did not run.',
  '- `workflow.clock.round-failed` — a whole round of the server clock failed, so no due automation was',
  '  looked at in that run. The `failure` field of the log entry says why; while it repeats, no schedule or',
  '  date automation fires.',
  '',
  `Logs Explorer: \`jsonPayload.${SIGNAL_FIELD}:*\`. Managed by \`microteia deploy\` — changes made here are`,
  'overwritten on the next deploy; clear `alerts.email` in microteia.yaml to remove it.',
].join('\n');

const MEMORY_DOCUMENTATION = [
  'A Cloud Function of this project was **killed for exceeding its memory**. The `service` label names it.',
  'The request it was serving failed; a scheduled function loses that tick, a trigger is retried.',
  '',
  'A single kill can be a spike. Repeated kills of the same function mean it needs more memory than it',
  'has: check whether a newer platform version raises it, and report it if not.',
  '',
  `Logs Explorer: \`${MEMORY_FILTER}\`. Managed by \`microteia deploy\` — changes made here are overwritten`,
  'on the next deploy; clear `alerts.email` in microteia.yaml to remove it.',
].join('\n');

const policy = (
  kind: string,
  displayName: string,
  severity: string,
  content: string,
  filter: string,
  labelExtractors: Record<string, string>,
  channels: string[],
): AlertPolicy => ({
  displayName,
  documentation: { content, mimeType: 'text/markdown' },
  userLabels: { [MANAGED_LABEL]: 'true', [ALERT_LABEL]: kind },
  conditions: [{ displayName, conditionMatchedLog: { filter, labelExtractors } }],
  combiner: 'OR',
  enabled: true,
  severity,
  // Uma política de log EXIGE o limite de envio. Cinco minutos é o mínimo do Cloud Monitoring: o relógio
  // que desiste a cada tique não manda mais que um e-mail nesse intervalo.
  alertStrategy: { notificationRateLimit: { period: '300s' }, autoClose: '1800s' },
  notificationChannels: [...channels].sort(),
});

export interface Heartbeat { function: string; withinMinutes: number }

/** O serviço do Cloud Run de uma function de 2ª geração: o nome dela em minúsculas. */
export const heartbeatService = (functionName: string): string => functionName.toLowerCase();

/**
 * As respostas 2xx do serviço. A condição é um LIMIAR — soma na janela abaixo de 1 —, e não uma condição de
 * ausência: medido no microteia-dev em 10/12/2026, o Cloud Run segue escrevendo pontos com valor ZERO por
 * ~20 min depois da última requisição, e para a ausência um zero é dado presente — com o relógio pausado
 * 30 min, ela não abriu incidente. O silêncio total (a série que some) é coberto por
 * `EVALUATION_MISSING_DATA_ACTIVE`. Somado por serviço, e não por revisão: um deploy troca a revisão.
 */
export const heartbeatFilter = (functionName: string): string =>
  'resource.type="cloud_run_revision"'
  + ` AND resource.labels.service_name="${heartbeatService(functionName)}"`
  + ' AND metric.type="run.googleapis.com/request_count"'
  + ' AND metric.labels.response_code_class="2xx"';

const heartbeatDocumentation = (heartbeats: readonly Heartbeat[]): string => [
  'A scheduled Microteia function has **stopped completing its runs**: no successful run within its window.',
  'Nothing it was meant to do in that time happened — for the server clock, no schedule or date automation fired.',
  '',
  ...heartbeats.map((heartbeat) => `- \`${heartbeat.function}\` — expected to succeed at least once every ${heartbeat.withinMinutes} minutes.`),
  '',
  'The usual causes: the function is killed for memory or time on every run (see "function killed for memory"),',
  'its Cloud Scheduler job is paused or deleted, or the last deploy left it broken. Its logs in Logs Explorer:',
  `\`resource.labels.service_name="${heartbeats.map((heartbeat) => heartbeatService(heartbeat.function)).join('" OR "')}"\`.`,
  'The incident closes by itself once a run succeeds again.',
  '',
  'Managed by `microteia deploy` — changes made here are overwritten on the next deploy; clear `alerts.email`',
  'in microteia.yaml to remove it.',
].join('\n');

const heartbeatPolicy = (heartbeats: readonly Heartbeat[], channels: string[]): AlertPolicy => ({
  displayName: 'Microteia — scheduled function stopped',
  documentation: { content: heartbeatDocumentation(heartbeats), mimeType: 'text/markdown' },
  userLabels: { [MANAGED_LABEL]: 'true', [ALERT_LABEL]: 'heartbeat' },
  conditions: heartbeats.map((heartbeat) => ({
    displayName: `${heartbeat.function} — no successful run in ${heartbeat.withinMinutes} min`,
    conditionThreshold: {
      filter: heartbeatFilter(heartbeat.function),
      comparison: 'COMPARISON_LT',
      thresholdValue: 1,
      // A janela é o alinhamento — no alerta ele é uma janela deslizante. A duração não pode ser zero com
      // `EVALUATION_MISSING_DATA_ACTIVE` (a API recusa); um minuto é o menor valor, e não muda o que se vê.
      duration: '60s',
      aggregations: [{
        alignmentPeriod: `${heartbeat.withinMinutes * 60}s`,
        perSeriesAligner: 'ALIGN_SUM',
        crossSeriesReducer: 'REDUCE_SUM',
        groupByFields: ['resource.label.service_name'],
      }],
      trigger: { count: 1 },
      evaluationMissingData: 'EVALUATION_MISSING_DATA_ACTIVE',
    },
  })),
  combiner: 'OR',
  enabled: true,
  severity: 'CRITICAL',
  alertStrategy: { autoClose: '1800s' },
  notificationChannels: [...channels].sort(),
});

/**
 * As leituras de documento de todos os bancos do projeto. É a métrica que a conta do Firestore acompanha,
 * e a que subiu 20 vezes com o relógio falhando a cada tique sem ninguém usar a aplicação (#131).
 */
export const READS_FILTER = 'resource.type="firestore.googleapis.com/Database"'
  + ' AND metric.type="firestore.googleapis.com/document/read_ops_count"';

/** A janela do limite: o dia, que é como a cota gratuita e a fatura contam leituras. */
export const READS_WINDOW_SECONDS = 86_400;

/** O valor de `alerts.reads`: um inteiro positivo, sem separador — `150000`, e não `150.000` nem `150k`. */
export const alertReads = (raw: string | null): number | null => {
  if (raw === null || raw.trim() === '') return null;
  const text = raw.trim();
  if (!/^\d+$/.test(text) || Number(text) === 0 || !Number.isSafeInteger(Number(text))) {
    throw new Error(`alerts.reads in ${ENVIRONMENT_FILE} must be a whole number of reads such as 150000, not "${raw}".`);
  }
  return Number(text);
};

const readsLimitText = (perDay: number): string => perDay.toLocaleString('en-US');

const readsDocumentation = (perDay: number): string => [
  `The Firestore databases of this project **read more than ${readsLimitText(perDay)} documents in 24 hours** —`,
  'the limit set in `alerts.reads`.',
  '',
  'Reads are what the Firestore bill grows with. A climb that nobody\'s use of the application explains',
  'usually means a function failing and being retried, or running far more often than it should: look at',
  'the Cloud Functions with the most invocations and errors in the same hours, and at the other Microteia',
  'alerts. If the installation simply grew, raise the limit.',
  '',
  'The window slides: the incident closes once the last 24 hours fall back under the limit.',
  '',
  'Managed by `microteia deploy` — changes made here are overwritten on the next deploy; clear `alerts.reads`',
  'in microteia.yaml to remove it.',
].join('\n');

const readsPolicy = (perDay: number, channels: string[]): AlertPolicy => ({
  displayName: 'Microteia — Firestore reads above the daily limit',
  documentation: { content: readsDocumentation(perDay), mimeType: 'text/markdown' },
  userLabels: { [MANAGED_LABEL]: 'true', [ALERT_LABEL]: 'reads' },
  conditions: [{
    displayName: `Firestore reads above ${readsLimitText(perDay)} in 24 h`,
    conditionThreshold: {
      filter: READS_FILTER,
      comparison: 'COMPARISON_GT',
      thresholdValue: perDay,
      // Sem duração: a soma do dia já é a janela, e esperar mais seria pagar mais um dia de leituras.
      duration: '0s',
      aggregations: [{
        alignmentPeriod: `${READS_WINDOW_SECONDS}s`,
        perSeriesAligner: 'ALIGN_SUM',
        crossSeriesReducer: 'REDUCE_SUM',
        groupByFields: [],
      }],
      trigger: { count: 1 },
    },
  }],
  combiner: 'OR',
  enabled: true,
  // Leitura alta é custo, não serviço parado: os outros alertas são os que dizem que algo quebrou.
  severity: 'WARNING',
  alertStrategy: { autoClose: `${READS_WINDOW_SECONDS}s` },
  notificationChannels: [...channels].sort(),
});

export const desiredPolicies = (
  channels: string[],
  signals: readonly string[] | undefined,
  heartbeats: readonly Heartbeat[] = [],
  reads: number | null = null,
): AlertPolicy[] => [
  // Um pacote anterior aos batimentos não tem o que vigiar por ausência: a política não é criada (e sai).
  ...(heartbeats.length === 0 ? [] : [heartbeatPolicy(heartbeats, channels)]),
  ...(reads === null ? [] : [readsPolicy(reads, channels)]),
  policy(
    'signals',
    'Microteia — operational signal',
    'CRITICAL',
    signalsDocumentation(signals),
    SIGNALS_FILTER,
    {
      signal: `EXTRACT(jsonPayload.${SIGNAL_FIELD})`,
      tenant: 'EXTRACT(jsonPayload.tenantId)',
      definition: 'EXTRACT(jsonPayload.definitionId)',
    },
    channels,
  ),
  policy(
    'memory',
    'Microteia — function killed for memory',
    'ERROR',
    MEMORY_DOCUMENTATION,
    MEMORY_FILTER,
    { service: 'EXTRACT(resource.labels.service_name)' },
    channels,
  ),
];

/**
 * O que a política no ar tem de diferente da desejada, olhando só o que a Microteia declara. O servidor
 * devolve campos a mais (nomes de condição, `creationRecord`), e compará-los faria toda volta alterar.
 */
export const policyDiffers = (current: AlertPolicy, desired: AlertPolicy): boolean => {
  const shape = (value: AlertPolicy) => JSON.stringify({
    displayName: value.displayName,
    documentation: value.documentation?.content ?? '',
    // Em ORDEM: o servidor devolve os rótulos noutra ordem que a enviada, e toda volta alterava.
    labels: Object.entries(value.userLabels ?? {}).sort(),
    conditions: (value.conditions ?? []).map((condition) => ({
      displayName: condition.displayName,
      filter: condition.conditionMatchedLog?.filter ?? null,
      extractors: Object.entries(condition.conditionMatchedLog?.labelExtractors ?? {}).sort(),
      threshold: condition.conditionThreshold === undefined ? null : {
        filter: condition.conditionThreshold.filter,
        comparison: condition.conditionThreshold.comparison,
        value: condition.conditionThreshold.thresholdValue ?? 0,
        duration: condition.conditionThreshold.duration ?? '0s',
        aggregations: (condition.conditionThreshold.aggregations ?? []).map((aggregation) => [
          aggregation.alignmentPeriod, aggregation.perSeriesAligner, aggregation.crossSeriesReducer,
          [...(aggregation.groupByFields ?? [])].sort(),
        ]),
        trigger: condition.conditionThreshold.trigger?.count ?? 1,
        missing: condition.conditionThreshold.evaluationMissingData ?? null,
      },
    })),
    combiner: value.combiner,
    enabled: value.enabled !== false,
    severity: value.severity ?? null,
    rate: value.alertStrategy?.notificationRateLimit?.period ?? null,
    autoClose: value.alertStrategy?.autoClose ?? null,
    channels: [...(value.notificationChannels ?? [])].sort(),
  });
  return shape(current) !== shape(desired);
};

export interface ChannelPlan {
  keep: NotificationChannel[];
  create: NotificationChannel[];
  remove: NotificationChannel[];
}

/** Os canais pelo endereço. Só os nossos entram na conta; um canal do escritório para o mesmo e-mail é dele. */
export const planChannels = (existing: NotificationChannel[], emails: string[]): ChannelPlan => {
  const managed = existing.filter((channel) => channel.type === 'email' && isManaged(channel.userLabels));
  const byEmail = new Map(managed.map((channel) => [channel.labels.email_address?.toLowerCase(), channel]));
  return {
    keep: emails.flatMap((email) => byEmail.get(email) ?? []),
    create: emails.filter((email) => !byEmail.has(email)).map(desiredChannel),
    remove: managed.filter((channel) => !emails.includes(channel.labels.email_address?.toLowerCase() ?? '')),
  };
};

export interface PolicyPlan {
  create: AlertPolicy[];
  update: Array<{ name: string; policy: AlertPolicy }>;
  unchanged: AlertPolicy[];
  remove: AlertPolicy[];
}

export const planPolicies = (existing: AlertPolicy[], desired: AlertPolicy[]): PolicyPlan => {
  const managed = existing.filter((item) => isManaged(item.userLabels));
  const byKind = new Map(managed.map((item) => [item.userLabels[ALERT_LABEL], item]));
  const plan: PolicyPlan = { create: [], update: [], unchanged: [], remove: [] };
  for (const wanted of desired) {
    const current = byKind.get(wanted.userLabels[ALERT_LABEL]);
    if (current === undefined) plan.create.push(wanted);
    else if (policyDiffers(current, wanted)) plan.update.push({ name: current.name as string, policy: wanted });
    else plan.unchanged.push(current);
  }
  const wantedKinds = new Set(desired.map((item) => item.userLabels[ALERT_LABEL]));
  // Duas nossas do mesmo tipo (um deploy interrompido entre criar e conferir): fica uma só, a conciliada.
  for (const item of managed) {
    const kind = item.userLabels[ALERT_LABEL];
    if (!wantedKinds.has(kind) || byKind.get(kind) !== item) plan.remove.push(item);
  }
  return plan;
};

/**
 * A recusa do Google virando o que fazer. 403 é quase sempre um dos dois: a conta do `gcloud` sem o papel,
 * ou a API desligada no projeto — e cada um tem um comando diferente. A API é ligada no PROJETO (é ele que
 * paga a cota da chamada); o papel pode ser de outro lugar, como o da conta de faturamento.
 */
export const accessHint = (
  status: number,
  body: string,
  projectId: string,
  api: string,
  role: string,
  scope: string = projectId,
): string => {
  if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(body)) {
    return `the ${api} API is off in ${projectId}. Enable it with: gcloud services enable ${api} --project ${projectId}`;
  }
  if (status === 403 || status === 401) {
    return `the signed-in gcloud account lacks ${role} on ${scope}.`;
  }
  return `${api} answered ${status}: ${body.slice(0, 300)}`;
};

export class AlertsAccessError extends Error {}

interface Access { api: string; role: string; scope?: string }

const call = async (
  projectId: string,
  url: string,
  init: { method: string; body?: unknown },
  access: Access,
): Promise<Record<string, unknown>> => {
  const token = await accessToken();
  const response = await fetch(url, {
    method: init.method,
    headers: {
      authorization: `Bearer ${token}`,
      'x-goog-user-project': projectId,
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new AlertsAccessError(accessHint(response.status, text, projectId, access.api, access.role, access.scope));
  }
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
};

const MONITORING_ACCESS: Access = { api: 'monitoring.googleapis.com', role: `${MONITORING_ROLE} (or Owner)` };

const monitoring = (projectId: string, path: string, init: { method: string; body?: unknown } = { method: 'GET' }) =>
  call(projectId, `${MONITORING}/${path}`, init, MONITORING_ACCESS);

/** Lista paginada de qualquer das APIs daqui: todas seguem `pageToken`/`nextPageToken`. */
const pages = async <T>(
  fetchPage: (query: string) => Promise<Record<string, unknown>>,
  key: string,
): Promise<T[]> => {
  const items: T[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ pageSize: '100', ...(pageToken === undefined ? {} : { pageToken }) });
    const page = await fetchPage(query.toString());
    items.push(...((page[key] as T[] | undefined) ?? []));
    pageToken = (page.nextPageToken as string | undefined) || undefined;
  } while (pageToken !== undefined);
  return items;
};

const listAll = <T>(projectId: string, collection: string): Promise<T[]> =>
  pages<T>((query) => monitoring(projectId, `projects/${projectId}/${collection}?${query}`), collection);

// ─── Orçamento (#137, fase 3) ──────────────────────────────────────────────────────────────────────────

export const BUDGET_ROLE = 'roles/billing.costsManager';
export const BUDGET_THRESHOLDS = [0.5, 0.9, 1] as const;
/** O Billing Budgets aceita até cinco canais por orçamento. */
export const BUDGET_MAX_CHANNELS = 5;

const BUDGETS = 'https://billingbudgets.googleapis.com/v1';
const BILLING = 'https://cloudbilling.googleapis.com/v1';
const RESOURCE_MANAGER = 'https://cloudresourcemanager.googleapis.com/v1';

export interface Budget {
  name?: string;
  displayName: string;
  budgetFilter: { projects: string[]; calendarPeriod?: string };
  amount: { specifiedAmount: { units: string; nanos?: number; currencyCode?: string } };
  thresholdRules: Array<{ thresholdPercent: number; spendBasis?: string }>;
  notificationsRule: { monitoringNotificationChannels: string[]; disableDefaultIamRecipients: boolean };
}

/**
 * O valor de `alerts.budget` no formato da API (`units` inteiro em texto, `nanos` para a fração). Não há
 * chave de moeda, de propósito: o orçamento é sempre na moeda da conta de faturamento, e uma moeda
 * diferente só faria a API recusar.
 */
export const alertBudget = (raw: string | null): { units: string; nanos: number } | null => {
  if (raw === null || raw.trim() === '') return null;
  const match = raw.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (match === null || (Number(match[1]) === 0 && Number(match[2] ?? 0) === 0)) {
    throw new Error(`alerts.budget in ${ENVIRONMENT_FILE} must be a positive amount such as 50 or 49.90, not "${raw}".`);
  }
  return { units: String(Number(match[1])), nanos: Number((match[2] ?? '').padEnd(9, '0') || 0) };
};

/** A declaração inteira, conferida antes de qualquer chamada — o `deploy` a usa para parar cedo. */
export const alertDeclaration = (alerts: { email: string | null; budget: string | null; reads?: string | null }) => {
  const emails = alertEmails(alerts.email);
  const budget = alertBudget(alerts.budget);
  const reads = alertReads(alerts.reads ?? null);
  if (budget !== null && emails.length === 0) {
    throw new Error(`alerts.budget in ${ENVIRONMENT_FILE} needs alerts.email: the budget e-mails the same addresses.`);
  }
  if (reads !== null && emails.length === 0) {
    throw new Error(`alerts.reads in ${ENVIRONMENT_FILE} needs alerts.email: the limit e-mails those addresses.`);
  }
  return { emails, budget, reads };
};

export const budgetDisplayName = (projectId: string): string => `Microteia — ${projectId}`;

/**
 * O orçamento é da CONTA de faturamento, que pode pagar vários projetos — e não tem rótulo. É nosso o que
 * tem o nosso nome E se limita a este projeto; um orçamento do escritório para o mesmo projeto, com outro
 * nome, é dele.
 */
export const isOwnBudget = (budget: Budget, projectId: string, projectNumber: string): boolean => {
  const projects = budget.budgetFilter?.projects ?? [];
  return budget.displayName === budgetDisplayName(projectId)
    && projects.length === 1
    && (projects[0] === `projects/${projectNumber}` || projects[0] === `projects/${projectId}`);
};

export const desiredBudget = (
  projectId: string,
  projectNumber: string,
  amount: { units: string; nanos: number },
  channels: string[],
): Budget => ({
  displayName: budgetDisplayName(projectId),
  budgetFilter: { projects: [`projects/${projectNumber}`], calendarPeriod: 'MONTH' },
  amount: { specifiedAmount: { units: amount.units, ...(amount.nanos === 0 ? {} : { nanos: amount.nanos }) } },
  thresholdRules: BUDGET_THRESHOLDS.map((thresholdPercent) => ({ thresholdPercent, spendBasis: 'CURRENT_SPEND' })),
  // Os administradores da conta continuam recebendo o e-mail do Google: o orçamento SOMA destinatários.
  notificationsRule: { monitoringNotificationChannels: [...channels].sort().slice(0, BUDGET_MAX_CHANNELS), disableDefaultIamRecipients: false },
});

/** O canal pelo id: o Billing pode devolver o projeto pelo número onde enviamos pelo id. */
const channelId = (name: string): string => name.split('/').pop() ?? name;

export const budgetDiffers = (current: Budget, desired: Budget): boolean => {
  const shape = (value: Budget) => JSON.stringify({
    units: String(value.amount?.specifiedAmount?.units ?? ''),
    nanos: value.amount?.specifiedAmount?.nanos ?? 0,
    thresholds: (value.thresholdRules ?? []).map((rule) => rule.thresholdPercent).sort(),
    channels: (value.notificationsRule?.monitoringNotificationChannels ?? []).map(channelId).sort(),
    mute: value.notificationsRule?.disableDefaultIamRecipients === true,
  });
  return shape(current) !== shape(desired);
};

export interface BudgetPlan {
  create: Budget | null;
  update: { name: string; budget: Budget } | null;
  remove: Budget[];
}

export const planBudget = (
  existing: Budget[],
  projectId: string,
  projectNumber: string,
  desired: Budget | null,
): BudgetPlan => {
  const own = existing.filter((budget) => isOwnBudget(budget, projectId, projectNumber));
  if (desired === null) return { create: null, update: null, remove: own };
  const [first, ...rest] = own;
  return {
    create: first === undefined ? desired : null,
    update: first !== undefined && budgetDiffers(first, desired) ? { name: first.name as string, budget: desired } : null,
    remove: rest,
  };
};

const reconcileBudget = async (input: {
  projectId: string;
  amount: { units: string; nanos: number } | null;
  channels: string[];
}): Promise<void> => {
  const { projectId } = input;
  const billingInfo = await call(projectId, `${BILLING}/projects/${projectId}/billingInfo`, { method: 'GET' }, {
    api: 'cloudbilling.googleapis.com', role: 'Viewer (or Owner)',
  });
  const account = billingInfo.billingAccountName as string | undefined;
  if (account === undefined || account === '') {
    throw new AlertsAccessError(`${projectId} has no billing account, so there is nothing to budget.`);
  }
  const project = await call(projectId, `${RESOURCE_MANAGER}/projects/${projectId}`, { method: 'GET' }, {
    api: 'cloudresourcemanager.googleapis.com', role: 'Viewer (or Owner)',
  });
  const projectNumber = String(project.projectNumber);

  const access: Access = { api: 'billingbudgets.googleapis.com', role: BUDGET_ROLE, scope: `the billing account (${account})` };
  const budgets = await pages<Budget>(
    (query) => call(projectId, `${BUDGETS}/${account}/budgets?${query}`, { method: 'GET' }, access),
    'budgets',
  );
  const plan = planBudget(
    budgets,
    projectId,
    projectNumber,
    input.amount === null ? null : desiredBudget(projectId, projectNumber, input.amount, input.channels),
  );

  // A moeda vem da resposta: é a da conta, que o Console nunca pergunta.
  const amountText = (budget: Record<string, unknown> | null): string => {
    if (input.amount === null) return '';
    const cents = input.amount.nanos === 0 ? '' : `.${String(input.amount.nanos).padStart(9, '0').slice(0, 2)}`;
    const currency = (budget?.amount as Budget['amount'] | undefined)?.specifiedAmount?.currencyCode;
    return [`${input.amount.units}${cents}`, currency].filter(Boolean).join(' ');
  };

  if (plan.create !== null) {
    const created = await call(projectId, `${BUDGETS}/${account}/budgets`, { method: 'POST', body: plan.create }, access);
    success(`monthly budget of ${amountText(created)}, alerting at 50 %, 90 % and 100 %`);
  }
  if (plan.update !== null) {
    const mask = 'displayName,budgetFilter,amount,thresholdRules,notificationsRule';
    const updated = await call(
      projectId,
      `${BUDGETS}/${plan.update.name}?updateMask=${mask}`,
      { method: 'PATCH', body: plan.update.budget },
      access,
    );
    success(`monthly budget updated to ${amountText(updated)}`);
  }
  for (const budget of plan.remove) {
    await call(projectId, `${BUDGETS}/${budget.name as string}`, { method: 'DELETE' }, access);
    success(`budget "${budget.displayName}" removed`);
  }
  if (input.amount !== null && input.channels.length > BUDGET_MAX_CHANNELS) {
    warn(`the budget e-mails only the first ${BUDGET_MAX_CHANNELS} addresses — Google's limit per budget.`);
  }
  if (input.amount !== null && plan.create === null && plan.update === null) {
    success(`monthly budget of ${amountText(null)} in place — nothing to change`);
  }
};

// ─── O passo inteiro ───────────────────────────────────────────────────────────────────────────────────

export type AlertsPart = 'monitoring' | 'budget';

export const parseAlertsState = (raw: string | null): Set<AlertsPart> =>
  new Set((raw ?? '').split(',').map((part) => part.trim())
    .filter((part): part is AlertsPart => part === 'monitoring' || part === 'budget'));

export const serializeAlertsState = (parts: ReadonlySet<AlertsPart>): string | null => {
  const ordered = (['monitoring', 'budget'] as const).filter((part) => parts.has(part));
  return ordered.length === 0 ? null : ordered.join(',');
};

export interface AlertsOutcome {
  /** O que deixar em `backend.alerts`. */
  state: string | null;
  ok: boolean;
}

/**
 * Concilia os alertas do projeto com o bloco `alerts:`. Sem declaração e sem estado, não faz chamada
 * nenhuma — a instalação que nunca declarou alerta não pode passar a depender do Cloud Monitoring.
 *
 * São três etapas que falham CADA UMA por conta própria, porque têm donos diferentes: o Monitoring é do
 * projeto, o orçamento é da conta de faturamento — quem administra um costuma não administrar o outro.
 * A remoção de canais vem por último, depois de o orçamento deixar de citá-los.
 */
export const applyAlerts = async (input: {
  projectId: string;
  email: string | null;
  budget: string | null;
  reads?: string | null;
  state: string | null;
  signals: readonly string[] | undefined;
  heartbeats?: readonly Heartbeat[];
}): Promise<AlertsOutcome> => {
  const { emails, budget, reads } = alertDeclaration({ email: input.email, budget: input.budget, reads: input.reads });
  const previous = parseAlertsState(input.state);
  if (emails.length === 0 && previous.size === 0) {
    info('  no alerts.email in microteia.yaml — nothing to set up');
    return { state: null, ok: true };
  }

  const next = new Set<AlertsPart>();
  let ok = true;
  const failed = (what: string, error: unknown): void => {
    if (!(error instanceof AlertsAccessError)) throw error;
    ok = false;
    warn(`${what}: ${error.message}`);
  };

  // 1. Canais e políticas — sem apagar canal ainda.
  let names: string[] = [];
  let staleChannels: NotificationChannel[] = [];
  let monitoringReady = false;
  let touched = false;
  try {
    const channelPlan = planChannels(await listAll<NotificationChannel>(input.projectId, 'notificationChannels'), emails);
    names = channelPlan.keep.map((channel) => channel.name as string);
    staleChannels = channelPlan.remove;
    for (const channel of channelPlan.create) {
      const created = await monitoring(input.projectId, `projects/${input.projectId}/notificationChannels`, {
        method: 'POST',
        body: channel,
      });
      touched = true;
      names.push(created.name as string);
      success(`notification channel for ${channel.labels.email_address}`);
    }

    const policyPlan = planPolicies(
      await listAll<AlertPolicy>(input.projectId, 'alertPolicies'),
      emails.length === 0 ? [] : desiredPolicies(names, input.signals, input.heartbeats, reads),
    );
    for (const wanted of policyPlan.create) {
      await monitoring(input.projectId, `projects/${input.projectId}/alertPolicies`, { method: 'POST', body: wanted });
      touched = true;
      success(`alert policy "${wanted.displayName}"`);
    }
    for (const { name, policy: wanted } of policyPlan.update) {
      // Sem `updateMask`, a política é SUBSTITUÍDA pela enviada — é o que se quer: o que foi mexido à mão
      // numa política nossa volta ao declarado, como a documentação dela avisa.
      await monitoring(input.projectId, name, { method: 'PATCH', body: wanted });
      success(`alert policy "${wanted.displayName}" updated`);
    }
    for (const item of policyPlan.remove) {
      await monitoring(input.projectId, item.name as string, { method: 'DELETE' });
      success(`alert policy "${item.displayName}" removed`);
    }
    monitoringReady = true;
    if (emails.length > 0 && channelPlan.create.length === 0 && policyPlan.create.length === 0 && policyPlan.update.length === 0) {
      success(`alerts in place for ${emails.join(', ')} — nothing to change`);
    }
  } catch (error) {
    failed(`alerts were not ${emails.length === 0 ? 'removed' : 'set up'}`, error);
  }

  // 2. O orçamento — precisa dos canais quando é criado; para ser removido, não.
  if (budget !== null || previous.has('budget')) {
    if (budget !== null && !monitoringReady) {
      warn('the budget was left as it is: it e-mails through the channels above, which could not be set up.');
      if (previous.has('budget')) next.add('budget');
    } else {
      try {
        await reconcileBudget({ projectId: input.projectId, amount: budget, channels: names });
        if (budget !== null) next.add('budget');
        else success('budget removed — the one Microteia created');
      } catch (error) {
        failed(`the budget was not ${budget === null ? 'removed' : 'set up'}`, error);
        if (previous.has('budget')) next.add('budget');
      }
    }
  }

  // 3. Os canais que sobraram, depois de nada nosso citá-los. `force` cobre uma política do escritório que
  // tenha passado a usar um canal nosso — o canal sai dela, e ela continua.
  if (monitoringReady) {
    try {
      for (const channel of staleChannels) {
        await monitoring(input.projectId, `${channel.name as string}?force=true`, { method: 'DELETE' });
        success(`notification channel for ${channel.labels.email_address} removed`);
      }
      if (emails.length > 0) next.add('monitoring');
      else success('alerts removed — nothing Microteia created is left in Cloud Monitoring');
    } catch (error) {
      failed('an old notification channel was not removed', error);
      next.add('monitoring');
    }
  } else if (previous.has('monitoring') || touched) {
    next.add('monitoring');
  }

  if (!ok) warn('  the rest of the deploy is not affected. Fix it and run: microteia deploy --only alerts');
  return { state: serializeAlertsState(next), ok };
};

/**
 * `microteia test-alerts` — grava um sinal de teste no log do projeto. Percorre o caminho inteiro
 * (log → política → canal → e-mail), que é a única prova de que o alerta chega: um canal criado com
 * sucesso não diz que o e-mail não cai no spam.
 */
export const testAlerts = async (args: ParsedArgs): Promise<void> => {
  const file = resolve(hasFlag(args, 'file') ? requiredFlag(args, 'file') : join(process.cwd(), ENVIRONMENT_FILE));
  const environment = await readEnvironment(file);
  const projectId = environment.firebase.projectId;
  if (projectId === null) throw new Error('This installation is not connected yet. Run "microteia connect --project <id>".');

  const emails = alertEmails(environment.alerts.email);
  if (emails.length === 0) {
    throw new Error(`There is no alerts.email in ${ENVIRONMENT_FILE}. Fill it in and run: microteia deploy --only alerts`);
  }
  if (!parseAlertsState(environment.backend.alerts).has('monitoring')) {
    throw new Error('The alerts are not set up in the project yet. Run: microteia deploy --only alerts');
  }

  heading(`Testing the alerts of ${projectId}`);
  await call(projectId, `${LOGGING}/entries:write`, {
    method: 'POST',
    body: {
      entries: [{
        logName: `projects/${projectId}/logs/microteia-alerts`,
        resource: { type: 'global', labels: { project_id: projectId } },
        severity: 'ERROR',
        jsonPayload: {
          [SIGNAL_FIELD]: TEST_SIGNAL,
          message: 'Test sent by "microteia test-alerts". Nothing is wrong.',
        },
      }],
    },
  }, { api: 'logging.googleapis.com', role: `${LOG_WRITER_ROLE} (or Owner)` });

  success('test signal written to the project log');
  // Medido no microteia-dev em 10/12/2026: o incidente abriu 10 s depois do teste, mas uma política criada
  // ou substituída ~1 min antes não abriu nenhum — ela leva alguns minutos para começar a avaliar.
  info('  if the alerts were set up minutes ago, a policy may not be evaluating yet: wait a few minutes');
  info('  and run this again.');
  info(`  an e-mail titled "Microteia — operational signal" should reach ${emails.join(', ')} within a few`);
  info('  minutes. If it does not, check the spam folder, then the policy in Cloud Monitoring › Alerting.');
  info('  The incident closes by itself after 30 minutes.');
  blank();
  bullets([`https://console.cloud.google.com/monitoring/alerting?project=${projectId}`]);
};
