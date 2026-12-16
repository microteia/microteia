import { describe, expect, it } from 'vitest';
import {
  accessFromPreflight,
  callableEndpoint,
  invocationIsPublic,
  invokerGrantCommand,
  invokerPolicyFrom,
  readCallableAccess,
  runServiceUrl,
  sampleOf,
  settleCallables,
  type CallableCheck,
} from './callableAccess.js';

/**
 * O preflight é a única verificação do Console que reproduz a chamada do NAVEGADOR. Ela existe porque um
 * deploy bem-sucedido não prova alcance: a concessão de invocação pública pode ser recusada por
 * política da organização, e aí a aplicação abre e toda chamada ao servidor falha como se fosse CORS.
 */
describe('alcance das callables pelo navegador', () => {
  it('trata 403 como IAM negando, não como function ausente', () => {
    expect(accessFromPreflight(403, null)).toBe('blocked');
  });

  it('trata 404 como function que não subiu naquela região', () => {
    expect(accessFromPreflight(404, null)).toBe('missing');
  });

  it('só considera alcançável o preflight que devolve o cabeçalho de CORS', () => {
    expect(accessFromPreflight(204, 'https://acme.web.app')).toBe('reachable');
    expect(accessFromPreflight(204, null)).toBe('unknown');
  });

  it('reconhece o Cloud Run sem instância por falta de cota, em vez de "não deu para confirmar" (#140)', () => {
    expect(accessFromPreflight(429, null)).toBe('quota');
    expect(accessFromPreflight(500, null, 'The request was aborted because there was no available instance.')).toBe('quota');
    expect(accessFromPreflight(503, null, 'Quota exceeded for total allowable CPU per project per region')).toBe('quota');
    expect(accessFromPreflight(500, null, 'Internal error')).toBe('unknown');
  });

  it('não emite veredito sobre o que não entende', () => {
    expect(accessFromPreflight(500, null)).toBe('unknown');
    expect(accessFromPreflight(401, null)).toBe('unknown');
  });

  it('monta o endereço com a região, que é o que o navegador chama', () => {
    expect(callableEndpoint('southamerica-east1', 'acme', 'getUserInfo'))
      .toBe('https://southamerica-east1-acme.cloudfunctions.net/getUserInfo');
  });

  it('nomeia o serviço do Cloud Run em minúsculas, que é como a function aparece lá', () => {
    const command = invokerGrantCommand('southamerica-east1', 'acme', 'getUserInfo');
    expect(command).toContain('add-iam-policy-binding getuserinfo');
    expect(command).toContain('--region=southamerica-east1');
    expect(command).toContain('--member=allUsers');
    expect(command).toContain('--role=roles/run.invoker');
  });
});

/**
 * O Firebase só concede `allUsers` ao CRIAR a function. A callable que nasceu como casca, ou cuja
 * concessão se perdeu, recusava para sempre, e a dica culpava uma política que nem existia (#140).
 */
describe('a concessão de invocação pública, quando a política da organização deixa', () => {
  it('lê a política efetiva como o gcloud a devolve', () => {
    expect(invokerPolicyFrom('{"constraint":"constraints/iam.allowedPolicyMemberDomains","listPolicy":{"allValues":"ALLOW"}}')).toBe('open');
    expect(invokerPolicyFrom('{"constraint":"constraints/iam.allowedPolicyMemberDomains"}')).toBe('open');
    expect(invokerPolicyFrom('{"listPolicy":{"allowedValues":["C0abc123"]}}')).toBe('restricted');
    expect(invokerPolicyFrom('{"listPolicy":{"allValues":"DENY"}}')).toBe('restricted');
    expect(invokerPolicyFrom('not json')).toBe('unknown');
  });

  const options = { projectId: 'acme', region: 'southamerica-east1', origin: 'https://acme.web.app' };
  const check = (name: string, access: CallableCheck['access']): CallableCheck => ({ name, access, status: null });

  /** Um projeto onde `deleteOrganization` está sem a concessão. `answers` é o que cada chamada real devolve. */
  const harness = (policy: string, grantCode = 0, answers: CallableCheck['access'][] = ['reachable']) => {
    const calls: string[][] = [];
    const probed: string[] = [];
    return {
      calls,
      probed,
      dependencies: {
        gcloud: async (args: string[]) => {
          calls.push(args);
          if (args[0] === 'resource-manager') return { code: 0, stdout: policy, stderr: '' };
          return { code: grantCode, stdout: '', stderr: '' };
        },
        read: async (names: string[]) => names.map((name) => check(name, name === 'deleteOrganization' ? 'blocked' : 'reachable')),
        probe: async (name: string) => {
          probed.push(name);
          return check(name, answers[Math.min(probed.length, answers.length) - 1]);
        },
        wait: async () => undefined,
      },
    };
  };
  const OPEN = '{"listPolicy":{"allValues":"ALLOW"}}';

  it('com todas públicas, chama UMA, quantas quer que sejam, e não pergunta da política (#152)', async () => {
    const names = [...Array.from({ length: 61 }, (_, index) => `callable${index}`), 'getUserInfo'];
    const { calls, probed, dependencies } = harness('{}');
    const result = await settleCallables(names, options, dependencies);
    expect(probed).toEqual(['getUserInfo']);
    expect(calls).toEqual([]);
    expect(result).toMatchObject({ policy: null, granted: [], sample: 'getUserInfo' });
    expect(result.checks.map((entry) => entry.name)).toEqual(names);
    expect(result.checks.every((entry) => entry.access === 'reachable')).toBe(true);
  });

  it('concede o que o Firebase concederia, e a amostra é a que recebeu a concessão', async () => {
    const { calls, probed, dependencies } = harness(OPEN, 0, ['blocked', 'reachable']);
    const result = await settleCallables(['getUserInfo', 'deleteOrganization'], options, dependencies);
    expect(calls[1]).toEqual([
      'run', 'services', 'add-iam-policy-binding', 'deleteorganization',
      '--region=southamerica-east1', '--project=acme', '--member=allUsers', '--role=roles/run.invoker',
      '--quiet', '--format=none',
    ]);
    expect(probed).toEqual(['deleteOrganization', 'deleteOrganization']);
    expect(result.granted).toEqual(['deleteOrganization']);
    expect(result.checks.map((entry) => entry.access)).toEqual(['reachable', 'reachable']);
  });

  it('a concessão que não pega depois das tentativas continua recusando', async () => {
    const { probed, dependencies } = harness(OPEN, 0, ['blocked']);
    const result = await settleCallables(['deleteOrganization'], options, dependencies);
    expect(probed).toHaveLength(4);
    expect(result).toMatchObject({ policy: 'open', granted: [] });
    expect(result.checks[0].access).toBe('blocked');
  });

  it('com a política restringindo, não tenta conceder nem chama a que recusa', async () => {
    const { calls, probed, dependencies } = harness('{"listPolicy":{"allowedValues":["C0abc123"]}}');
    const result = await settleCallables(['deleteOrganization'], options, dependencies);
    expect(calls).toHaveLength(1);
    expect(probed).toEqual([]);
    expect(result).toMatchObject({ policy: 'restricted', granted: [], sample: null });
    expect(result.checks[0].access).toBe('blocked');
  });

  it('a concessão recusada continua recusando, e não é contada como feita', async () => {
    const { dependencies } = harness(OPEN, 1);
    const result = await settleCallables(['deleteOrganization'], options, dependencies);
    expect(result).toMatchObject({ policy: 'open', granted: [] });
    expect(result.checks[0].access).toBe('blocked');
  });

  it('sem poder ler as concessões, chama uma e diz que as outras não foram lidas', async () => {
    const { probed, dependencies } = harness('{}');
    const result = await settleCallables(['runReport', 'getUserInfo', 'runAction'], options, {
      ...dependencies,
      read: async (names) => names.map((name) => check(name, 'unread')),
    });
    expect(probed).toEqual(['getUserInfo']);
    expect(result.checks.map((entry) => entry.access)).toEqual(['unread', 'reachable', 'unread']);
  });

  it('a recusa que só a chamada mostrou vem com a política lida, para o relatório dizer o motivo', async () => {
    const { calls, dependencies } = harness('{"listPolicy":{"allValues":"DENY"}}', 0, ['blocked']);
    const result = await settleCallables(['getUserInfo'], options, dependencies);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ policy: 'restricted', granted: [] });
    expect(result.checks[0].access).toBe('blocked');
  });

  it('a amostra nunca é uma que já se sabe que não responde', () => {
    expect(sampleOf([check('a', 'missing'), check('b', 'blocked')], [])).toBeNull();
    expect(sampleOf([check('a', 'missing'), check('b', 'reachable')], [])).toBe('b');
  });
});

/** A leitura não chama a callable: é o que deixa a conferência sem custo de CPU (#152). */
describe('a concessão de invocação, lida na API do Cloud Run', () => {
  const options = { projectId: 'acme', region: 'southamerica-east1', origin: 'https://acme.web.app' };
  const PUBLIC = { bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }] };

  const reading = (answers: Record<string, { status: number; body?: unknown }>) => {
    const urls: string[] = [];
    return {
      urls,
      read: async (url: string) => {
        urls.push(url);
        const answer = answers[url.slice(url.lastIndexOf('/') + 1)] ?? { status: 404 };
        return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
      },
    };
  };

  it('só `allUsers` sem condição conta como pública', () => {
    expect(invocationIsPublic(PUBLIC)).toBe(true);
    expect(invocationIsPublic({ etag: 'ACAB' })).toBe(false);
    expect(invocationIsPublic({ bindings: [{ role: 'roles/run.invoker', members: ['allAuthenticatedUsers'] }] })).toBe(false);
    expect(invocationIsPublic({ bindings: [{ role: 'roles/run.viewer', members: ['allUsers'] }] })).toBe(false);
    expect(invocationIsPublic({ bindings: [{ role: 'roles/run.invoker', members: ['allUsers'], condition: { expression: 'false' } }] })).toBe(false);
  });

  it('a pública custa uma leitura, na API de administração e nunca no endereço da function', async () => {
    const { urls, read } = reading({ 'getuserinfo:getIamPolicy': { status: 200, body: PUBLIC } });
    const [result] = await readCallableAccess(['getUserInfo'], options, read);
    expect(result.access).toBe('reachable');
    expect(urls).toEqual([`${runServiceUrl('southamerica-east1', 'acme', 'getUserInfo')}:getIamPolicy`]);
    expect(urls[0]).not.toContain('cloudfunctions.net');
  });

  it('separa a que recusa da que não existe: o Cloud Run responde 200 vazio para as duas', async () => {
    const { read } = reading({
      'runaction:getIamPolicy': { status: 200, body: { etag: 'ACAB' } },
      runaction: { status: 200, body: {} },
      'runreport:getIamPolicy': { status: 200, body: { etag: 'ACAB' } },
      'runscript:getIamPolicy': { status: 200, body: { etag: 'ACAB' } },
      runscript: { status: 200, body: { invokerIamDisabled: true } },
    });
    const result = await readCallableAccess(['runAction', 'runReport', 'runScript'], options, read);
    expect(result.map((entry) => entry.access)).toEqual(['blocked', 'missing', 'reachable']);
  });

  it('sem permissão ou sem rede não acusa ninguém', async () => {
    const { read } = reading({ 'runaction:getIamPolicy': { status: 403 } });
    expect((await readCallableAccess(['runAction'], options, read))[0].access).toBe('unread');
    expect((await readCallableAccess(['runAction'], options, async () => { throw new Error('offline'); }))[0].access).toBe('unread');
  });

  it('lê poucas por vez, e devolve todas na ordem pedida', async () => {
    const names = Array.from({ length: 62 }, (_, index) => `callable${index}`);
    let open = 0;
    let peak = 0;
    const result = await readCallableAccess(names, options, async () => {
      open += 1;
      peak = Math.max(peak, open);
      await new Promise((done) => { setTimeout(done, 1); });
      open -= 1;
      return new Response(JSON.stringify(PUBLIC), { status: 200 });
    });
    expect(result.map((entry) => entry.name)).toEqual(names);
    expect(peak).toBeLessThanOrEqual(8);
  });
});
