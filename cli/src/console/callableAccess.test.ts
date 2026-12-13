import { describe, expect, it } from 'vitest';
import {
  accessFromPreflight,
  callableEndpoint,
  invokerGrantCommand,
  invokerPolicyFrom,
  settleCallables,
  type CallableCheck,
} from './callableAccess.js';

/**
 * Esta é a única verificação do Console que reproduz a chamada do NAVEGADOR. Ela existe porque um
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

  const harness = (policy: string, grantCode = 0, afterGrant: CallableCheck['access'] = 'reachable') => {
    const calls: string[][] = [];
    let granted = false;
    return {
      calls,
      dependencies: {
        gcloud: async (args: string[]) => {
          calls.push(args);
          if (args[0] === 'resource-manager') return { code: 0, stdout: policy, stderr: '' };
          granted = grantCode === 0;
          return { code: grantCode, stdout: '', stderr: '' };
        },
        probe: async (names: string[]) => names.map((name) =>
          check(name, name === 'deleteOrganization' ? (granted ? afterGrant : 'blocked') : 'reachable')),
        wait: async () => undefined,
      },
    };
  };

  it('não pergunta nada quando todas respondem', async () => {
    const { calls, dependencies } = harness('{}');
    const result = await settleCallables(['getUserInfo'], options, {
      ...dependencies,
      probe: async (names) => names.map((name) => check(name, 'reachable')),
    });
    expect(calls).toEqual([]);
    expect(result.policy).toBeNull();
  });

  it('concede o que o Firebase concederia e confere de novo', async () => {
    const { calls, dependencies } = harness('{"listPolicy":{"allValues":"ALLOW"}}');
    const result = await settleCallables(['getUserInfo', 'deleteOrganization'], options, dependencies);
    expect(calls[1]).toEqual([
      'run', 'services', 'add-iam-policy-binding', 'deleteorganization',
      '--region=southamerica-east1', '--project=acme', '--member=allUsers', '--role=roles/run.invoker',
      '--quiet', '--format=none',
    ]);
    expect(result.granted).toEqual(['deleteOrganization']);
    expect(result.checks.map((entry) => entry.access)).toEqual(['reachable', 'reachable']);
  });

  it('com a política restringindo, não tenta conceder', async () => {
    const { calls, dependencies } = harness('{"listPolicy":{"allowedValues":["C0abc123"]}}');
    const result = await settleCallables(['deleteOrganization'], options, dependencies);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ policy: 'restricted', granted: [] });
    expect(result.checks[0].access).toBe('blocked');
  });

  it('a concessão recusada continua recusando, e não é contada como feita', async () => {
    const { dependencies } = harness('{"listPolicy":{"allValues":"ALLOW"}}', 1);
    const result = await settleCallables(['deleteOrganization'], options, dependencies);
    expect(result).toMatchObject({ policy: 'open', granted: [] });
    expect(result.checks[0].access).toBe('blocked');
  });
});
