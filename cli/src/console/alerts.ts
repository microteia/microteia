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
 * O que a Microteia cria leva `microteia-managed`; o que o escritório criou à mão nunca é lido como
 * nosso, e por isso nunca é alterado nem apagado. A falha (permissão, API desligada) vira aviso com o
 * papel que falta e não derruba o deploy: alerta é vigilância, e a instalação funciona sem ele.
 */

export const MANAGED_LABEL = 'microteia-managed';
export const ALERT_LABEL = 'microteia-alert';
export const ALERTS_APPLIED = 'applied';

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
    conditionMatchedLog: { filter: string; labelExtractors: Record<string, string> };
  }>;
  combiner: string;
  enabled: boolean;
  severity: string;
  alertStrategy: { notificationRateLimit: { period: string }; autoClose: string };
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

export const desiredPolicies = (channels: string[], signals: readonly string[] | undefined): AlertPolicy[] => [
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
 * ou a API desligada no projeto — e cada um tem um comando diferente.
 */
export const accessHint = (status: number, body: string, projectId: string, api: string, role: string): string => {
  if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(body)) {
    return `the ${api} API is off in ${projectId}. Enable it with: gcloud services enable ${api} --project ${projectId}`;
  }
  if (status === 403 || status === 401) {
    return `the signed-in gcloud account lacks ${role} on ${projectId} (or an equivalent, such as Owner).`;
  }
  return `${api} answered ${status}: ${body.slice(0, 300)}`;
};

export class AlertsAccessError extends Error {}

const call = async (
  projectId: string,
  url: string,
  init: { method: string; body?: unknown },
  api: string,
  role: string,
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
  if (!response.ok) throw new AlertsAccessError(accessHint(response.status, text, projectId, api, role));
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
};

const monitoring = (projectId: string, path: string, init: { method: string; body?: unknown } = { method: 'GET' }) =>
  call(projectId, `${MONITORING}/${path}`, init, 'monitoring.googleapis.com', MONITORING_ROLE);

const listAll = async <T>(projectId: string, collection: string, key: string): Promise<T[]> => {
  const items: T[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ pageSize: '200', ...(pageToken === undefined ? {} : { pageToken }) });
    const page = await monitoring(projectId, `projects/${projectId}/${collection}?${query}`);
    items.push(...((page[key] as T[] | undefined) ?? []));
    pageToken = (page.nextPageToken as string | undefined) || undefined;
  } while (pageToken !== undefined);
  return items;
};

export interface AlertsOutcome {
  /** O que deixar em `backend.alerts`. */
  state: string | null;
  ok: boolean;
}

/**
 * Concilia os alertas do projeto com o `alerts.email`. Sem endereço e sem estado, não faz chamada
 * nenhuma — a instalação que nunca declarou alerta não pode passar a depender do Cloud Monitoring.
 */
export const applyAlerts = async (input: {
  projectId: string;
  email: string | null;
  state: string | null;
  signals: readonly string[] | undefined;
}): Promise<AlertsOutcome> => {
  const emails = alertEmails(input.email);
  if (emails.length === 0 && input.state === null) {
    info('  no alerts.email in microteia.yaml — nothing to set up');
    return { state: null, ok: true };
  }

  let touched = false;
  try {
    const channels = await listAll<NotificationChannel>(input.projectId, 'notificationChannels', 'notificationChannels');
    const channelPlan = planChannels(channels, emails);

    const names = channelPlan.keep.map((channel) => channel.name as string);
    for (const channel of channelPlan.create) {
      const created = await monitoring(input.projectId, `projects/${input.projectId}/notificationChannels`, {
        method: 'POST',
        body: channel,
      });
      touched = true;
      names.push(created.name as string);
      success(`notification channel for ${channel.labels.email_address}`);
    }

    const policies = await listAll<AlertPolicy>(input.projectId, 'alertPolicies', 'alertPolicies');
    const policyPlan = planPolicies(policies, emails.length === 0 ? [] : desiredPolicies(names, input.signals));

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
    // Os canais saem DEPOIS das políticas que os citam; `force` cobre uma política do escritório que
    // tenha passado a usar um canal nosso — o canal sai dela, e ela continua.
    for (const channel of channelPlan.remove) {
      await monitoring(input.projectId, `${channel.name as string}?force=true`, { method: 'DELETE' });
      success(`notification channel for ${channel.labels.email_address} removed`);
    }

    if (emails.length === 0) {
      success('alerts removed — nothing Microteia created is left in Cloud Monitoring');
      return { state: null, ok: true };
    }
    if (policyPlan.create.length === 0 && policyPlan.update.length === 0 && channelPlan.create.length === 0) {
      success(`alerts in place for ${emails.join(', ')} — nothing to change`);
    }
    return { state: ALERTS_APPLIED, ok: true };
  } catch (error) {
    if (!(error instanceof AlertsAccessError)) throw error;
    warn(`alerts were not ${emails.length === 0 ? 'removed' : 'set up'}: ${error.message}`);
    warn('  the rest of the deploy is not affected. Fix it and run: microteia deploy --only alerts');
    return { state: input.state ?? (touched ? ALERTS_APPLIED : null), ok: false };
  }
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
  if (environment.backend.alerts !== ALERTS_APPLIED) {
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
  }, 'logging.googleapis.com', LOG_WRITER_ROLE);

  success('test signal written to the project log');
  info(`  an e-mail titled "Microteia — operational signal" should reach ${emails.join(', ')} within a few`);
  info('  minutes. If it does not, check the spam folder, then the policy in Cloud Monitoring › Alerting.');
  info('  The incident closes by itself after 30 minutes.');
  blank();
  bullets([`https://console.cloud.google.com/monitoring/alerting?project=${projectId}`]);
};
