import { hasFlag } from '../shared/args.js';
import type { ParsedArgs } from '../shared/args.js';
import { sleep } from '../shared/run.js';
import { info } from '../shared/ui.js';
import { CPU_QUOTA_FLOOR_VCPU } from './cpuQuota.js';
import type { DeployedFunction } from './regionOrphans.js';

/**
 * O ritmo do deploy das functions num projeto com pouca cota de CPU do Cloud Run (#153).
 *
 * Toda revisão nova liga uma instância para provar que funciona, e ela segura a CPU da function mesmo
 * parada. Em 95 revisões que não receberam chamada nenhuma, em dois deploys de uma instalação de
 * produção, ela ficou de pé de 14 a 16 minutos. É esse número que torna o consumo do deploy previsível:
 * o que ele toma da cota volta um quarto de hora depois.
 *
 * Por isso o limite é uma SOMA de CPU por janela, e não um número de functions por comando: vinte
 * gatilhos de 0,17 ocupam o mesmo que três callables e pouco.
 */
export const INSTANCE_IDLE_MINUTES = 16;

/** A parte da cota que o deploy pode tomar. O resto é de quem está usando o sistema. */
export const LIVE_SHARE = 0.5;
/** Na primeira instalação ninguém usa o sistema ainda: a folga é para os primeiros gatilhos e quem for testar. */
export const FIRST_INSTALL_SHARE = 0.8;

/** Depois de uma recusa pela cota: 5, 10 e 15 minutos. Quem tomou a CPU não foi só este deploy. */
const REFUSAL_PAUSE_MINUTES = 5;
const REFUSAL_PAUSE_CEILING_MINUTES = 15;

/** Um `firebase deploy` de um lote leva de 90 a 150 segundos. Só serve à estimativa. */
const COMMAND_MINUTES = 2;

/** A espera é conferida contra o relógio em pedaços: o `setTimeout` para quando a máquina dorme. */
const WAIT_STEP_SECONDS = 30;
const MINUTE_MS = 60_000;

interface Hold {
  at: number;
  cpu: number;
}

export interface DeployPace {
  /** A CPU de cada function, da listagem que o comando já fez. Sem ela, cada uma conta como 1 vCPU. */
  learn: (deployed: DeployedFunction[] | null, region: string) => void;
  /** O próximo lote: o começo da fila que cabe em metade do orçamento, com `most` como teto. */
  take: (queue: readonly string[], most: number) => string[];
  /** Diz o ritmo e o tempo esperado, quando a fila não cabe de uma vez. */
  announce: (queue: readonly string[], most: number) => void;
  /** Espera até o lote caber no orçamento e a pausa de uma recusa passar. */
  waitFor: (names: readonly string[]) => Promise<void>;
  /** O que subiu segura CPU daqui em diante; a recusa pela cota adia o próximo comando. */
  settle: (succeeded: readonly string[], refusedByQuota: boolean) => void;
  minutesFor: (queue: readonly string[], most: number) => number;
}

export interface PaceOptions {
  quota: number;
  share: number;
  now?: () => number;
  pause?: (seconds: number) => Promise<void>;
  say?: (text: string) => void;
}

const vcpu = (value: number): string => String(Math.round(value * 10) / 10);

/** Soma de frações de CPU: 0,1666 somado vinte vezes não pode reprovar um lote por erro de arredondamento. */
const fits = (cpu: number, limit: number): boolean => cpu <= limit + 0.001;

/**
 * Quando `cpu` cabe no orçamento, dado o que já está de pé. Com a janela vazia ele sempre cabe: a function
 * mais pesada que o orçamento inteiro sobe sozinha, em vez de esperar para sempre.
 */
const readyAt = (holds: readonly Hold[], cpu: number, budget: number, from: number): number => {
  const standing = holds
    .map((hold) => ({ cpu: hold.cpu, until: hold.at + INSTANCE_IDLE_MINUTES * MINUTE_MS }))
    .filter((hold) => hold.until > from)
    .sort((left, right) => left.until - right.until);

  let used = standing.reduce((sum, hold) => sum + hold.cpu, 0);
  let ready = from;
  for (const hold of standing) {
    if (fits(used + cpu, budget)) break;
    used -= hold.cpu;
    ready = hold.until;
  }
  return ready;
};

export const makeDeployPace = (options: PaceOptions): DeployPace => {
  const budget = options.quota * options.share;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? sleep;
  const say = options.say ?? info;

  const cpuByName = new Map<string, number>();
  let holds: Hold[] = [];
  let pausedUntil = 0;
  let refusals = 0;
  let announced = false;

  const weigh = (names: readonly string[]): number =>
    names.reduce((sum, name) => sum + (cpuByName.get(name) ?? 1), 0);

  const take = (queue: readonly string[], most: number): string[] => {
    const batch: string[] = [];
    for (const name of queue) {
      if (batch.length >= Math.max(1, most)) break;
      if (batch.length > 0 && !fits(weigh([...batch, name]), budget / 2)) break;
      batch.push(name);
    }
    return batch;
  };

  const minutesFor = (queue: readonly string[], most: number): number => {
    const start = now();
    const planned = [...holds];
    let clock = Math.max(start, pausedUntil);
    let rest = [...queue];
    while (rest.length > 0) {
      const batch = take(rest, most);
      const cpu = weigh(batch);
      clock = readyAt(planned, cpu, budget, clock) + COMMAND_MINUTES * MINUTE_MS;
      planned.push({ at: clock, cpu });
      rest = rest.slice(batch.length);
    }
    return Math.ceil((clock - start) / MINUTE_MS);
  };

  return {
    learn: (deployed, region) => {
      for (const entry of deployed ?? []) {
        if (entry.region !== region) continue;
        // A 1ª geração não é serviço do Cloud Run, e não conta nesta cota.
        if (entry.platform === 'gcfv1') cpuByName.set(entry.name, 0);
        else if (entry.cpu !== null) cpuByName.set(entry.name, entry.cpu);
      }
    },

    take,
    minutesFor,

    announce: (queue, most) => {
      const cpu = weigh(queue);
      if (fits(cpu, budget / 2)) return;
      if (!announced) {
        say(`  this project may hold ${vcpu(options.quota)} vCPU at once, and each new revision holds its own for about`);
        say(`  ${INSTANCE_IDLE_MINUTES - 1} minutes. This deploy takes at most ${vcpu(budget)} of them at a time and leaves the rest to`);
        say('  the application. Choose another pace with --batch <n> and --delay <seconds>.');
        announced = true;
      }
      say(`  ${queue.length} function(s), ${vcpu(cpu)} vCPU in all: about ${minutesFor(queue, most)} minutes.`);
    },

    waitFor: async (names) => {
      const cpu = weigh(names);
      let told = false;
      for (;;) {
        const current = now();
        holds = holds.filter((hold) => hold.at + INSTANCE_IDLE_MINUTES * MINUTE_MS > current);
        const ready = Math.max(pausedUntil, readyAt(holds, cpu, budget, current));
        if (ready <= current) return;
        if (!told) {
          const minutes = Math.ceil((ready - current) / MINUTE_MS);
          const reason = pausedUntil > current
            ? 'the CPU quota was used up'
            : `${vcpu(holds.reduce((sum, hold) => sum + hold.cpu, 0))} of ${vcpu(budget)} vCPU taken by this deploy`;
          say(`        waiting up to ${minutes} min for instances to go idle (${reason})`);
          told = true;
        }
        await pause(Math.min(WAIT_STEP_SECONDS, Math.ceil((ready - current) / 1000)));
      }
    },

    settle: (succeeded, refusedByQuota) => {
      if (succeeded.length > 0) holds.push({ at: now(), cpu: weigh(succeeded) });
      if (!refusedByQuota) {
        if (succeeded.length > 0) refusals = 0;
        return;
      }
      refusals += 1;
      pausedUntil = now() + Math.min(refusals * REFUSAL_PAUSE_MINUTES, REFUSAL_PAUSE_CEILING_MINUTES) * MINUTE_MS;
    },
  };
};

/**
 * O ritmo deste comando, ou nenhum: com a cota folgada ou ilegível vale o lote de sempre, e o `--batch` ou
 * o `--delay` de quem roda vence qualquer conta nossa.
 */
export const paceFor = (args: ParsedArgs, quota: number | null, firstInstall: boolean): DeployPace | undefined => {
  if (quota === null || quota >= CPU_QUOTA_FLOOR_VCPU || quota <= 0) return undefined;
  if (hasFlag(args, 'batch') || hasFlag(args, 'delay')) return undefined;
  return makeDeployPace({ quota, share: firstInstall ? FIRST_INSTALL_SHARE : LIVE_SHARE });
};
