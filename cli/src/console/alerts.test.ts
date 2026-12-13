import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repoRoot } from '../shared/paths.js';

const printed: string[] = [];

vi.mock('../shared/ui.js', () => {
  const record = (line: string): void => { printed.push(line); };
  return {
    blank: () => undefined, bullets: () => undefined, heading: record, failure: record, info: record,
    pending: record, step: record, success: record, warn: record,
  };
});

let tokenAsked = 0;
vi.mock('./firestoreRest.js', () => ({
  authorizedFetch: async (
    projectId: string,
    url: string | URL,
    init: { method?: string; body?: string; headers?: Record<string, string> } = {},
  ) => {
    tokenAsked += 1;
    return fetch(url, { ...init, headers: { ...init.headers, authorization: 'Bearer token', 'x-goog-user-project': projectId } });
  },
}));

const {
  ALERT_LABEL,
  MANAGED_LABEL,
  MEMORY_FILTER,
  SIGNAL_FIELD,
  SIGNALS_FILTER,
  READS_FILTER,
  accessHint,
  alertBudget,
  alertReads,
  alertDeclaration,
  alertEmails,
  parseAlertsState,
  planBudget,
  desiredBudget,
  serializeAlertsState,
  applyAlerts,
  desiredPolicies,
  planChannels,
  planPolicies,
} = await import('./alerts.js');
type AlertPolicy = import('./alerts.js').AlertPolicy;
type NotificationChannel = import('./alerts.js').NotificationChannel;
type Budget = import('./alerts.js').Budget;

/**
 * Um Cloud Monitoring em memória, que responde como o de verdade: devolve o recurso com `name`,
 * `creationRecord` e nomes de condição que ninguém enviou — é contra isso que a conciliação tem de achar
 * "nada a mudar".
 */
const fakeMonitoring = () => {
  const channels = new Map<string, NotificationChannel>();
  const policies = new Map<string, AlertPolicy>();
  const writes: string[] = [];
  let sequence = 0;
  let refuse: { status: number; body: string } | null = null;
  let refuseBilling: { status: number; body: string } | null = null;
  const budgets = new Map<string, Budget>();

  const handler = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const parsed = new URL(String(url));
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });

    // O faturamento é outra API, com outro dono: recusa à parte.
    if (parsed.host !== 'monitoring.googleapis.com') {
      // Recusa só a API de orçamentos: ler o `billingInfo` o dono do projeto sempre pode.
      if (refuseBilling !== null && parsed.host.startsWith('billingbudgets')) {
        return new Response(refuseBilling.body, { status: refuseBilling.status });
      }
      const path = parsed.pathname.replace('/v1/', '');
      if (method !== 'GET') writes.push(`${method} ${parsed.host.split('.')[0]} ${path}`);
      if (parsed.host.startsWith('cloudbilling')) return json({ billingAccountName: 'billingAccounts/AAA-BBB' });
      if (parsed.host.startsWith('cloudresourcemanager')) return json({ projectNumber: '123' });
      if (path.endsWith('/budgets')) {
        if (method === 'GET') return json({ budgets: [...budgets.values()] });
        const name = `${path}/b${(sequence += 1)}`;
        budgets.set(name, { ...body, name, amount: { specifiedAmount: { ...body.amount.specifiedAmount, currencyCode: 'BRL' } } });
        return json(budgets.get(name));
      }
      if (method === 'PATCH') {
        budgets.set(path, { ...body, name: path });
        return json(budgets.get(path));
      }
      if (method === 'DELETE') {
        budgets.delete(path);
        return json({});
      }
      return new Response('unexpected', { status: 500 });
    }

    if (refuse !== null) return new Response(refuse.body, { status: refuse.status });
    const path = parsed.pathname.replace('/v3/', '');

    if (method !== 'GET') writes.push(`${method} ${path}`);
    if (path.endsWith('/notificationChannels')) {
      if (method === 'GET') return json({ notificationChannels: [...channels.values()] });
      const name = `${path}/c${(sequence += 1)}`;
      channels.set(name, { ...body, name, creationRecord: { mutateTime: 'x' } });
      return json(channels.get(name));
    }
    if (path.endsWith('/alertPolicies')) {
      if (method === 'GET') return json({ alertPolicies: [...policies.values()] });
      const name = `${path}/p${(sequence += 1)}`;
      const echoed = {
        ...body,
        name,
        creationRecord: { mutateTime: 'x' },
        conditions: body.conditions.map((condition: object, index: number) => ({ ...condition, name: `${name}/conditions/${index}` })),
      };
      policies.set(name, echoed);
      return json(echoed);
    }
    if (method === 'PATCH') {
      policies.set(path, { ...body, name: path });
      return json(policies.get(path));
    }
    if (method === 'DELETE') {
      channels.delete(path);
      policies.delete(path);
      return json({});
    }
    return new Response('unexpected', { status: 500 });
  };

  return {
    channels,
    policies,
    writes,
    handler,
    budgets,
    refuseWith: (status: number, body: string) => { refuse = { status, body }; },
    refuseBillingWith: (status: number, body: string) => { refuseBilling = { status, body }; },
  };
};

let monitoring = fakeMonitoring();

beforeEach(() => {
  printed.length = 0;
  tokenAsked = 0;
  monitoring = fakeMonitoring();
  vi.stubGlobal('fetch', vi.fn(monitoring.handler));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const run = (
  email: string | null,
  state: string | null,
  signals: string[] | undefined = ['workflow.clock.given-up'],
  budget: string | null = null,
  heartbeats: Array<{ function: string; withinMinutes: number }> = [],
) => applyAlerts({ projectId: 'acme', email, budget, state, signals, heartbeats });

describe('alerts.email', () => {
  it('lê endereços separados por vírgula, sem repetir e sem caixa', () => {
    expect(alertEmails(null)).toEqual([]);
    expect(alertEmails(' Ops@Acme.example, ti@acme.example ,ops@acme.example ')).toEqual(['ops@acme.example', 'ti@acme.example']);
  });

  it('recusa o que não é e-mail, nomeando o valor', () => {
    expect(() => alertEmails('ops@acme.example, ops-acme')).toThrow(/ops-acme/);
  });
});

describe('conciliação dos alertas com o projeto (#137)', () => {
  it('sem endereço e sem estado, não pede token nem chama o Cloud Monitoring', async () => {
    expect(await run(null, null)).toEqual({ state: null, ok: true });
    expect(tokenAsked).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cria um canal por endereço e as duas políticas, apontando para eles', async () => {
    expect(await run('ops@acme.example, ti@acme.example', null)).toEqual({ state: 'monitoring', ok: true });
    expect([...monitoring.channels.values()].map((channel) => channel.labels.email_address).sort())
      .toEqual(['ops@acme.example', 'ti@acme.example']);
    const created = [...monitoring.policies.values()];
    expect(created.map((item) => item.userLabels[ALERT_LABEL]).sort()).toEqual(['memory', 'signals']);
    for (const item of created) {
      expect(item.userLabels[MANAGED_LABEL]).toBe('true');
      expect(item.notificationChannels).toEqual([...monitoring.channels.keys()].sort());
      expect(item.alertStrategy.notificationRateLimit?.period).toBe('300s');
    }
  });

  it('rodar de novo não muda nada', async () => {
    await run('ops@acme.example', null);
    monitoring.writes.length = 0;
    expect(await run('ops@acme.example', 'monitoring')).toEqual({ state: 'monitoring', ok: true });
    expect(monitoring.writes).toEqual([]);
  });

  it('um endereço trocado troca o canal e atualiza as políticas no lugar', async () => {
    await run('ops@acme.example', null);
    const before = [...monitoring.policies.keys()].sort();
    monitoring.writes.length = 0;
    await run('noc@acme.example', 'monitoring');
    expect([...monitoring.channels.values()].map((channel) => channel.labels.email_address)).toEqual(['noc@acme.example']);
    expect([...monitoring.policies.keys()].sort()).toEqual(before);
    expect(monitoring.writes.filter((write) => write.startsWith('PATCH'))).toHaveLength(2);
  });

  it('um sinal novo num upgrade só reescreve a documentação, sem política nova', async () => {
    await run('ops@acme.example', null);
    monitoring.writes.length = 0;
    await run('ops@acme.example', 'monitoring', ['workflow.clock.given-up', 'other.signal']);
    expect(monitoring.writes).toHaveLength(1);
    expect(monitoring.writes[0]).toMatch(/^PATCH /);
    const signals = [...monitoring.policies.values()].find((item) => item.userLabels[ALERT_LABEL] === 'signals');
    expect(signals?.documentation.content).toContain('`other.signal`');
  });

  it('esvaziar o endereço remove só o que a Microteia criou', async () => {
    const own: NotificationChannel = {
      name: 'projects/acme/notificationChannels/mine', type: 'email', displayName: 'mine', labels: { email_address: 'ops@acme.example' },
    };
    const ownPolicy = { ...desiredPolicies([], undefined)[0], name: 'projects/acme/alertPolicies/mine', userLabels: { team: 'ops' } };
    monitoring.channels.set(own.name as string, own);
    monitoring.policies.set(ownPolicy.name, ownPolicy);

    await run('ops@acme.example', null);
    expect(await run(null, 'monitoring')).toEqual({ state: null, ok: true });
    expect([...monitoring.channels.keys()]).toEqual([own.name]);
    expect([...monitoring.policies.keys()]).toEqual([ownPolicy.name]);
  });

  it('sem permissão, avisa o papel que falta e não derruba quem chamou', async () => {
    monitoring.refuseWith(403, '{"error":{"status":"PERMISSION_DENIED"}}');
    expect(await run('ops@acme.example', null)).toEqual({ state: null, ok: false });
    expect(printed.join('\n')).toMatch(/roles\/monitoring\.editor/);

    // O estado anterior fica: o que já existia continua lá até uma volta conseguir conciliar.
    expect(await run(null, 'monitoring')).toEqual({ state: 'monitoring', ok: false });
  });
});

describe('o plano', () => {
  it('canal do escritório para o mesmo endereço não é nosso: o nosso é criado ao lado', () => {
    const theirs: NotificationChannel = { name: 'n1', type: 'email', displayName: 'x', labels: { email_address: 'ops@acme.example' } };
    const plan = planChannels([theirs], ['ops@acme.example']);
    expect(plan.create).toHaveLength(1);
    expect(plan.remove).toEqual([]);
  });

  it('rótulos e extratores devolvidos noutra ordem não são mudança', () => {
    const [signals] = desiredPolicies(['c1'], undefined);
    const reversed = (record: Record<string, string>) => Object.fromEntries(Object.entries(record).reverse());
    const echoed = {
      ...signals,
      name: 'p1',
      userLabels: reversed(signals.userLabels),
      conditions: signals.conditions.map((condition) => ({
        ...condition,
        conditionMatchedLog: { ...condition.conditionMatchedLog, labelExtractors: reversed(condition.conditionMatchedLog.labelExtractors) },
      })),
    };
    expect(planPolicies([echoed], [signals]).unchanged).toHaveLength(1);
  });

  it('duas políticas nossas do mesmo tipo: fica uma', () => {
    const [signals] = desiredPolicies(['c1'], undefined);
    const plan = planPolicies(
      [{ ...signals, name: 'p1' }, { ...signals, name: 'p2' }],
      desiredPolicies(['c1'], undefined),
    );
    expect(plan.remove.map((item) => item.name)).toHaveLength(1);
    expect(plan.unchanged.map((item) => item.name)).toHaveLength(1);
  });
});

describe('os filtros', () => {
  /** O Console é publicado sem `functions/src`, e por isso repete o nome do campo; aqui as duas pontas se encontram. */
  it('o campo do sinal é o mesmo que o kernel grava', () => {
    const source = readFileSync(join(repoRoot, 'functions/src/domain/services/operationalSignals.ts'), 'utf8');
    expect(source).toMatch(new RegExp(`OPERATIONAL_SIGNAL_FIELD\\s*=\\s*'${SIGNAL_FIELD}'`));
    expect(SIGNALS_FILTER).toContain(`jsonPayload.${SIGNAL_FIELD}:*`);
  });

  /** A linha que o Cloud Run escreve, copiada dos logs de produção em 10/12/2026. */
  it('o de memória procura o texto e o log que o Cloud Run usa', () => {
    const recorded = "'Memory limit of 256 MiB exceeded with 262 MiB used. Consider increasing the memory limit, see https://cloud.google.com/functions/docs/configuring/memory'";
    const phrase = MEMORY_FILTER.match(/textPayload:"([^"]+)"/)?.[1] as string;
    expect(recorded).toContain(phrase);
    expect(MEMORY_FILTER).toContain('log_id("run.googleapis.com/varlog/system")');
  });
});

describe('a recusa do Google', () => {
  it('API desligada vira o comando que a liga; 403 vira o papel', () => {
    expect(accessHint(403, 'SERVICE_DISABLED', 'acme', 'monitoring.googleapis.com', 'roles/monitoring.editor'))
      .toContain('gcloud services enable monitoring.googleapis.com --project acme');
    expect(accessHint(403, 'PERMISSION_DENIED', 'acme', 'monitoring.googleapis.com', 'roles/monitoring.editor'))
      .toContain('roles/monitoring.editor');
  });
});

describe('alerts.budget (#137, fase 3)', () => {
  it('lê o valor no formato da API, sem moeda', () => {
    expect(alertBudget(null)).toBeNull();
    expect(alertBudget('50')).toEqual({ units: '50', nanos: 0 });
    expect(alertBudget('49.9')).toEqual({ units: '49', nanos: 900_000_000 });
    expect(alertBudget('49.90')).toEqual({ units: '49', nanos: 900_000_000 });
  });

  it('recusa valor que não é quantia positiva, e orçamento sem e-mail', () => {
    for (const raw of ['0', '-5', '50 USD', '1.234', 'abc']) expect(() => alertBudget(raw), raw).toThrow(/alerts\.budget/);
    expect(() => alertDeclaration({ email: null, budget: '50' })).toThrow(/needs alerts\.email/);
  });

  it('o estado diz o que foi aplicado, em ordem fixa', () => {
    expect(serializeAlertsState(parseAlertsState('budget, monitoring'))).toBe('monitoring,budget');
    expect(serializeAlertsState(parseAlertsState(null))).toBeNull();
  });

  it('cria o orçamento só deste projeto, avisando os mesmos canais a 50, 90 e 100 %', async () => {
    expect(await run('ops@acme.example', null, undefined, '50')).toEqual({ state: 'monitoring,budget', ok: true });
    const [created] = [...monitoring.budgets.values()];
    expect(created.budgetFilter.projects).toEqual(['projects/123']);
    expect(created.thresholdRules.map((rule) => rule.thresholdPercent)).toEqual([0.5, 0.9, 1]);
    expect(created.notificationsRule.monitoringNotificationChannels).toEqual([...monitoring.channels.keys()]);
    expect(created.notificationsRule.disableDefaultIamRecipients).toBe(false);
    expect(printed.join('\n')).toMatch(/50 BRL/);
  });

  it('rodar de novo não muda nada; trocar o valor atualiza no lugar', async () => {
    await run('ops@acme.example', null, undefined, '50');
    monitoring.writes.length = 0;
    await run('ops@acme.example', 'monitoring,budget', undefined, '50');
    expect(monitoring.writes).toEqual([]);

    await run('ops@acme.example', 'monitoring,budget', undefined, '80');
    expect(monitoring.writes).toHaveLength(1);
    expect(monitoring.writes[0]).toMatch(/^PATCH billingbudgets /);
    expect([...monitoring.budgets.values()][0].amount.specifiedAmount.units).toBe('80');
  });

  it('tirar o valor remove só o nosso; o do escritório, e o de outro projeto, ficam', async () => {
    const theirs = { ...desiredBudget('acme', '123', { units: '999', nanos: 0 }, []), displayName: 'Team budget', name: 'billingAccounts/AAA-BBB/budgets/t' };
    const otherProject = { ...desiredBudget('acme', '456', { units: '10', nanos: 0 }, []), name: 'billingAccounts/AAA-BBB/budgets/o' };
    monitoring.budgets.set(theirs.name, theirs);
    monitoring.budgets.set(otherProject.name, otherProject);

    await run('ops@acme.example', null, undefined, '50');
    expect(await run('ops@acme.example', 'monitoring,budget')).toEqual({ state: 'monitoring', ok: true });
    expect([...monitoring.budgets.keys()].sort()).toEqual([otherProject.name, theirs.name].sort());
  });

  it('sem o papel na conta de faturamento, o orçamento avisa e os alertas do Monitoring ficam', async () => {
    monitoring.refuseBillingWith(403, '{"error":{"status":"PERMISSION_DENIED"}}');
    expect(await run('ops@acme.example', null, undefined, '50')).toEqual({ state: 'monitoring', ok: false });
    expect(printed.join('\n')).toMatch(/roles\/billing\.costsManager on the billing account/);
    expect(monitoring.policies.size).toBe(2);
  });

  it('o canal trocado só sai depois de o orçamento deixar de citá-lo', async () => {
    await run('ops@acme.example', null, undefined, '50');
    const old = [...monitoring.channels.keys()][0];
    monitoring.writes.length = 0;
    await run('noc@acme.example', 'monitoring,budget', undefined, '50');
    const order = monitoring.writes.map((write) => write.split(' ')[0] + (write.includes('budgets') ? ' budget' : write.includes('notificationChannels') ? ' channel' : ' policy'));
    expect(order.indexOf('PATCH budget')).toBeLessThan(order.indexOf('DELETE channel'));
    expect(monitoring.channels.has(old)).toBe(false);
  });

  it('o plano reconhece o nosso pelo nome E pelo projeto', () => {
    const ours = { ...desiredBudget('acme', '123', { units: '50', nanos: 0 }, ['c']), name: 'b1' };
    expect(planBudget([ours], 'acme', '123', null).remove).toEqual([ours]);
    expect(planBudget([ours], 'acme', '999', null).remove).toEqual([]);
  });
});

describe('batimento — o silêncio como sinal (#137, fase 4)', () => {
  const CLOCK = [{ function: 'runWorkflowClock', withinMinutes: 30 }];

  it('cria o limiar sobre as respostas 2xx do serviço: menos de uma na janela, e o silêncio total conta', async () => {
    await run('ops@acme.example', null, undefined, null, CLOCK);
    const heartbeat = [...monitoring.policies.values()].find((item) => item.userLabels[ALERT_LABEL] === 'heartbeat');
    const threshold = heartbeat?.conditions[0].conditionThreshold;
    expect(threshold?.filter).toContain('resource.labels.service_name="runworkflowclock"');
    expect(threshold?.filter).toContain('metric.labels.response_code_class="2xx"');
    expect(threshold).toMatchObject({ comparison: 'COMPARISON_LT', thresholdValue: 1, duration: '60s' });
    expect(threshold?.aggregations[0].alignmentPeriod).toBe('1800s');
    // Os zeros que o Cloud Run escreve depois da última requisição não podem segurar o alerta.
    expect(threshold?.evaluationMissingData).toBe('EVALUATION_MISSING_DATA_ACTIVE');
    expect(heartbeat?.alertStrategy.notificationRateLimit).toBeUndefined();
    expect(heartbeat?.documentation.content).toContain('`runWorkflowClock`');
  });

  it('rodar de novo não muda nada', async () => {
    await run('ops@acme.example', null, undefined, null, CLOCK);
    monitoring.writes.length = 0;
    await run('ops@acme.example', 'monitoring', undefined, null, CLOCK);
    expect(monitoring.writes).toEqual([]);
  });

  it('a janela trocada num upgrade atualiza no lugar; um pacote sem batimentos a remove', async () => {
    await run('ops@acme.example', null, undefined, null, CLOCK);
    monitoring.writes.length = 0;
    await run('ops@acme.example', 'monitoring', undefined, null, [{ function: 'runWorkflowClock', withinMinutes: 45 }]);
    expect(monitoring.writes).toHaveLength(1);
    expect(monitoring.writes[0]).toMatch(/^PATCH /);

    await run('ops@acme.example', 'monitoring', undefined, null, []);
    expect([...monitoring.policies.values()].map((item) => item.userLabels[ALERT_LABEL]).sort()).toEqual(['memory', 'signals']);
  });
});

describe('alerts.reads — leituras do Firestore no dia (#132)', () => {
  const runReads = (reads: string | null, state: string | null = null, email: string | null = 'ops@acme.example') =>
    applyAlerts({ projectId: 'acme', email, budget: null, reads, state, signals: ['workflow.clock.given-up'] });
  const readsPolicy = () => [...monitoring.policies.values()].find((item) => item.userLabels[ALERT_LABEL] === 'reads');

  it('lê um inteiro positivo; recusa separador, sufixo, zero e limite sem e-mail', () => {
    expect(alertReads(null)).toBeNull();
    expect(alertReads('  ')).toBeNull();
    expect(alertReads(' 150000 ')).toBe(150000);
    for (const bad of ['150.000', '150k', '0', '-5', '1e6']) {
      expect(() => alertReads(bad)).toThrow(`not "${bad}"`);
    }
    expect(() => alertDeclaration({ email: null, budget: null, reads: '150000' })).toThrow('needs alerts.email');
  });

  it('sem alerts.reads, nenhuma política de leituras', async () => {
    await runReads(null);
    expect(readsPolicy()).toBeUndefined();
  });

  it('cria o limite sobre a soma das leituras de todos os bancos em 24 h, apontando para os canais', async () => {
    await runReads('150000');
    const policy = readsPolicy();
    const threshold = policy?.conditions[0].conditionThreshold;
    expect(threshold?.filter).toBe(READS_FILTER);
    expect(threshold).toMatchObject({ comparison: 'COMPARISON_GT', thresholdValue: 150000, duration: '0s' });
    expect(threshold?.aggregations).toEqual([
      { alignmentPeriod: '86400s', perSeriesAligner: 'ALIGN_SUM', crossSeriesReducer: 'REDUCE_SUM', groupByFields: [] },
    ]);
    expect(threshold?.evaluationMissingData).toBeUndefined();
    expect(policy).toMatchObject({ severity: 'WARNING', alertStrategy: { autoClose: '86400s' } });
    expect(policy?.notificationChannels).toEqual([...monitoring.channels.keys()]);
    expect(policy?.documentation.content).toContain('150,000 documents in 24 hours');
  });

  it('rodar de novo não muda nada; trocar o limite atualiza no lugar; esvaziar remove só ela', async () => {
    await runReads('150000');
    monitoring.writes.length = 0;
    await runReads('150000', 'monitoring');
    expect(monitoring.writes).toEqual([]);

    await runReads('300000', 'monitoring');
    expect(monitoring.writes).toHaveLength(1);
    expect(monitoring.writes[0]).toMatch(/^PATCH /);
    expect(readsPolicy()?.conditions[0].conditionThreshold?.thresholdValue).toBe(300000);

    monitoring.writes.length = 0;
    const outcome = await runReads(null, 'monitoring');
    expect(monitoring.writes).toHaveLength(1);
    expect(monitoring.writes[0]).toMatch(/^DELETE /);
    expect([...monitoring.policies.values()].map((item) => item.userLabels[ALERT_LABEL]).sort()).toEqual(['memory', 'signals']);
    expect(outcome.state).toBe('monitoring');
  });

  it('a política de leituras feita à mão pelo escritório não é tocada', async () => {
    const own: AlertPolicy = {
      ...desiredPolicies([], undefined, [], 150000).find((item) => item.userLabels[ALERT_LABEL] === 'reads') as AlertPolicy,
      name: 'projects/acme/alertPolicies/mine',
      displayName: 'Leituras do Firestore acima de 150 mil em 24 h',
      userLabels: {},
    };
    monitoring.policies.set(own.name as string, own);
    await runReads('200000');
    expect(monitoring.policies.get('projects/acme/alertPolicies/mine')).toEqual(own);
    expect(readsPolicy()?.conditions[0].conditionThreshold?.thresholdValue).toBe(200000);
  });
});
