import { describe, expect, it } from 'vitest';
import { parseArgs } from '../shared/args.js';
import { INSTANCE_IDLE_MINUTES, makeDeployPace, paceFor } from './deployPace.js';
import type { DeployedFunction } from './regionOrphans.js';

const REGION = 'southamerica-east1';

const running = (name: string, cpu: number | null, platform = 'gcfv2', region = REGION): DeployedFunction =>
  ({ name, region, hash: 'h', state: 'ACTIVE', platform, cpu });

const setup = (quota = 20, share = 0.5) => {
  let clock = 0;
  const said: string[] = [];
  const pace = makeDeployPace({
    quota,
    share,
    now: () => clock,
    pause: async (seconds) => { clock += seconds * 1000; },
    say: (text) => said.push(text),
  });
  return { pace, said, minute: () => clock / 60_000, advance: (minutes: number) => { clock += minutes * 60_000; } };
};

const named = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

describe('o tamanho do lote, medido em CPU', () => {
  it('cabem mais gatilhos que callables no mesmo lote', () => {
    const { pace } = setup();
    const triggers = named('trigger', 40);
    pace.learn(triggers.map((name) => running(name, 0.1666)), REGION);
    expect(pace.take(triggers, 40)).toHaveLength(30);
    expect(pace.take(named('callable', 40), 40)).toHaveLength(5);
  });

  it('o teto por comando continua valendo', () => {
    const { pace } = setup();
    const triggers = named('trigger', 40);
    pace.learn(triggers.map((name) => running(name, 0.1666)), REGION);
    expect(pace.take(triggers, 20)).toHaveLength(20);
  });

  it('a 1ª geração não pesa, e a cópia de outra região não ensina nada', () => {
    const { pace } = setup();
    pace.learn([running('old', null, 'gcfv1'), running('elsewhere', 0.1666, 'gcfv2', 'us-central1')], REGION);
    expect(pace.take(['old', ...named('callable', 9)], 20)).toHaveLength(6);
    expect(pace.take(['elsewhere', ...named('callable', 9)], 20)).toHaveLength(5);
  });

  it('a function mais pesada que o orçamento sobe sozinha, em vez de nunca', async () => {
    const { pace, minute } = setup(2);
    pace.learn([running('heavy', 4)], REGION);
    expect(pace.take(['heavy', 'next'], 20)).toEqual(['heavy']);
    await pace.waitFor(['heavy']);
    expect(minute()).toBe(0);
  });
});

describe('a espera', () => {
  it('só começa quando o orçamento acabou, e termina quando a primeira instância sai', async () => {
    const { pace, minute, advance, said } = setup();
    for (const batch of [named('a', 5), named('b', 5)]) {
      await pace.waitFor(batch);
      pace.settle(batch, false);
      advance(2);
    }
    expect(minute()).toBe(4);
    await pace.waitFor(named('c', 5));
    expect(minute()).toBe(INSTANCE_IDLE_MINUTES);
    expect(said.join('\n')).toContain('10 of 10 vCPU taken by this deploy');
  });

  it('cresce a cada recusa seguida, até quinze minutos, e volta ao começo quando sobe', async () => {
    const { pace, minute } = setup();
    const waited = async (): Promise<number> => {
      const before = minute();
      await pace.waitFor(['a']);
      return minute() - before;
    };
    const waits: number[] = [];
    for (let round = 0; round < 4; round += 1) {
      pace.settle([], true);
      waits.push(await waited());
    }
    pace.settle(['a'], false);
    pace.settle([], true);
    waits.push(await waited());
    expect(waits).toEqual([5, 10, 15, 15, 5]);
  });
});

describe('a estimativa', () => {
  it('um pacote inteiro com 20 vCPU leva cerca de duas horas, e a primeira instalação menos', () => {
    const triggers = named('trigger', 50);
    const queue = [...triggers, ...named('callable', 65)];
    const minutes = [0.5, 0.8].map((share) => {
      const { pace } = setup(20, share);
      pace.learn(triggers.map((name) => running(name, 0.1666)), REGION);
      return pace.minutesFor(queue, 20);
    });
    expect(minutes[0]).toBeGreaterThan(90);
    expect(minutes[0]).toBeLessThan(140);
    expect(minutes[1]).toBeLessThan(minutes[0]);
  });

  it('poucas functions não são anunciadas nem esperam', () => {
    const { pace, said } = setup();
    pace.announce(['a', 'b'], 20);
    expect(said).toEqual([]);
  });
});

describe('quando o ritmo vale', () => {
  it('só com a cota lida e curta', () => {
    expect(paceFor(parseArgs([]), 20, false)).toBeDefined();
    expect(paceFor(parseArgs([]), 100, false)).toBeUndefined();
    expect(paceFor(parseArgs([]), null, false)).toBeUndefined();
    expect(paceFor(parseArgs([]), Number.POSITIVE_INFINITY, false)).toBeUndefined();
  });

  it('a escolha de quem roda vence', () => {
    expect(paceFor(parseArgs(['--batch', '5']), 20, false)).toBeUndefined();
    expect(paceFor(parseArgs(['--delay', '60']), 20, false)).toBeUndefined();
  });
});
