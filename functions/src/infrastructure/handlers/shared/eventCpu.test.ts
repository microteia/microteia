import { describe, expect, it, vi } from 'vitest';

// O `firebase-functions` exige o projeto ao montar alguns gatilhos; o valor não sai daqui.
vi.hoisted(() => { process.env.GCLOUD_PROJECT ??= 'demo-test'; });

vi.mock('../../firebase/initFirebase', () => ({
  initFirebase: () => undefined,
  getDb: () => { throw new Error('no database in this test'); },
  getBucket: () => { throw new Error('no bucket in this test'); },
}));

/**
 * Os gatilhos que ficam com 1 vCPU, cada um com o porquê. Entrar nesta lista é decisão, e o motivo fica
 * escrito aqui: sem ele, a próxima function de gatilho voltaria a segurar 1 vCPU da cota sem ninguém
 * perceber (#140).
 */
const FULL_CPU: Record<string, string> = {
  recomputeAggregatesOnEntityChange:
    'atende a rajada com concurrency 20 numa instância, e CPU abaixo de 1 obriga concurrency 1',
};

interface Endpoint {
  platform?: string;
  cpu?: number | string;
  concurrency?: number | null;
  eventTrigger?: unknown;
  scheduleTrigger?: unknown;
}

/** Carregado uma vez: são as 124 functions do kernel, e a carga leva dezenas de segundos no vitest. */
let loaded: Promise<Array<[string, Endpoint]>> | null = null;
const endpoints = (): Promise<Array<[string, Endpoint]>> => {
  loaded ??= import('../../../index').then((kernel: Record<string, unknown>) => Object.entries(kernel)
    .map(([name, value]): [string, Endpoint | undefined] => [name, (value as { __endpoint?: Endpoint })?.__endpoint])
    .filter((entry): entry is [string, Endpoint] => entry[1] !== undefined));
  return loaded;
};

/**
 * Só a 2ª geração: ela é que roda no Cloud Run e segura CPU da cota. A de 1ª geração (`onUserCreated`, um
 * gatilho de autenticação) já usa a CPU da memória dela, e não aceita a opção.
 */
const isEvent = (endpoint: Endpoint): boolean =>
  endpoint.platform === 'gcfv2' && (endpoint.eventTrigger !== undefined || endpoint.scheduleTrigger !== undefined);

describe('a CPU das functions de gatilho (#140)', () => {
  it('todo gatilho de evento ou agendado usa a CPU da 1ª geração, salvo a exceção escrita', async () => {
    const wrong = (await endpoints())
      .filter(([name, endpoint]) => isEvent(endpoint) && FULL_CPU[name] === undefined && endpoint.cpu !== 'gcf_gen1')
      .map(([name, endpoint]) => `${name}: cpu ${String(endpoint.cpu ?? '(default 1)')}`);
    expect(wrong).toEqual([]);
  }, 60_000);

  it('a exceção continua sendo um gatilho, e com 1 vCPU — senão ela sai da lista', async () => {
    const all = new Map(await endpoints());
    for (const name of Object.keys(FULL_CPU)) {
      const endpoint = all.get(name);
      expect(endpoint !== undefined && isEvent(endpoint), name).toBe(true);
      expect(endpoint?.cpu, name).toBeUndefined();
    }
  }, 60_000);

  it('as callables e os endpoints HTTP ficam com 1 vCPU: é nelas que alguém espera', async () => {
    const fractional = (await endpoints())
      .filter(([, endpoint]) => !isEvent(endpoint) && endpoint.cpu !== undefined)
      .map(([name]) => name);
    expect(fractional).toEqual([]);
  }, 60_000);

  it('nenhuma function com CPU fracionada pede mais de um evento por instância', async () => {
    const conflicting = (await endpoints())
      .filter(([, endpoint]) => endpoint.cpu === 'gcf_gen1' && (endpoint.concurrency ?? 1) > 1)
      .map(([name]) => name);
    expect(conflicting).toEqual([]);
  }, 60_000);
});
