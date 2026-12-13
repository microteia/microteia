import { bullets, info, success, warn } from '../shared/ui.js';
import type { DeployedFunction } from './regionOrphans.js';
import type { Gcloud } from './sessionSigning.js';

/**
 * A casca: a function que existe no Cloud Functions em estado `FAILED`, sem serviço do Cloud Run e sem
 * gatilho do Eventarc atrás dela.
 *
 * É o que sobra de uma criação que o Google recusou no meio — a cota de CPU da região esgotada no
 * health check da primeira revisão é o caso que a produziu (#140). Ela não serve nada, e o pior é o que
 * ela faz com a tentativa seguinte: sem o gatilho, o `firebase` a lê como uma function HTTPS e recusa
 * transformá-la em gatilho ("Changing from an HTTPS function to a background triggered function is not
 * allowed"), em toda tentativa. Foram sete functions assim numa instalação, e o deploy terminava sempre
 * com as mesmas faltando, sem que nenhuma linha dissesse que bastava apagá-las.
 */
export const HTTPS_TO_BACKGROUND = /Changing from an HTTPS function to a background triggered function is not allowed/;

/** As mensagens de estado que dizem que não há nada atrás da function. */
const NOTHING_BEHIND = new Set(['CloudRunServiceNotFound', 'EventarcTriggerNotFound']);

/**
 * As functions DESTA execução que a listagem mostra em `FAILED` na região do pacote.
 *
 * Só as desta execução, e só na região do pacote: uma function que este comando não vai subir não é
 * assunto dele, e a cópia em região abandonada tem o seu próprio caminho (`clearRegionOrphans`).
 */
export const failedInRun = (
  listing: readonly DeployedFunction[] | null,
  names: readonly string[],
  region: string,
): string[] => {
  if (listing === null) return [];
  const wanted = new Set(names);
  return [...new Set(
    listing
      .filter((entry) => entry.region === region && entry.state === 'FAILED' && wanted.has(entry.name))
      .map((entry) => entry.name),
  )].sort();
};

/**
 * A resposta do `gcloud functions describe --format=json` é de uma casca.
 *
 * `FAILED` sozinho não basta: uma atualização recusada também deixa a function em `FAILED`, e ali a
 * revisão anterior continua servindo. Apagar essa seria derrubar o que funciona para consertar o que
 * nem chegou a subir. O que separa as duas é o Google dizer que o serviço não existe.
 */
export const isShell = (describeJson: string): boolean => {
  try {
    const parsed = JSON.parse(describeJson) as { state?: unknown; stateMessages?: unknown };
    if (parsed.state !== 'FAILED' || !Array.isArray(parsed.stateMessages)) return false;
    return parsed.stateMessages.some((message: unknown) =>
      typeof message === 'object' && message !== null
      && NOTHING_BEHIND.has(String((message as { type?: unknown }).type)));
  } catch {
    return false;
  }
};

export interface ShellContext {
  projectId: string;
  region: string;
  gcloud: Gcloud;
}

export type ShellOutcome = 'removed' | 'not-a-shell' | 'unreadable' | 'delete-failed';

/**
 * Confere e, se for casca, apaga. Nunca lança: sem `gcloud`, ou sem permissão, a resposta é que não
 * deu para saber, e o deploy segue para a falha que ele já sabe explicar.
 */
export const removeShell = async (name: string, context: ShellContext): Promise<ShellOutcome> => {
  const location = [`--region=${context.region}`, `--project=${context.projectId}`];
  const described = await context.gcloud(['functions', 'describe', name, ...location, '--format=json']);
  if (described.code !== 0) return 'unreadable';
  if (!isShell(described.stdout)) return 'not-a-shell';

  const deleted = await context.gcloud(['functions', 'delete', name, ...location, '--quiet']);
  return deleted.code === 0 ? 'removed' : 'delete-failed';
};

export const shellDeleteCommand = (name: string, context: Pick<ShellContext, 'projectId' | 'region'>): string =>
  `gcloud functions delete ${name} --region=${context.region} --project=${context.projectId}`;

/**
 * Antes do deploy: a casca de uma function desta execução sai, anunciada.
 *
 * Apagar sem perguntar é seguro só porque `removeShell` confere que não há NADA atrás dela — ela não
 * serve chamada nem evento, e o deploy que vem a seguir a recria. Perguntar seria pedir licença para
 * consertar o que o próprio deploy deixou, num comando que roda sem terminal. Devolve as apagadas.
 */
export const clearFailedShells = async (
  names: readonly string[],
  listing: readonly DeployedFunction[] | null,
  context: ShellContext,
): Promise<string[]> => {
  const failed = failedInRun(listing, names, context.region);
  if (failed.length === 0) return [];

  const removed: string[] = [];
  const left: string[] = [];
  for (const name of failed) {
    const outcome = await removeShell(name, context);
    if (outcome === 'removed') removed.push(name);
    else if (outcome !== 'not-a-shell') left.push(name);
  }

  if (removed.length > 0) {
    success(`deleted ${removed.length} function(s) left FAILED with nothing behind them by an earlier create:`);
    bullets(removed);
    info('  they served nothing, and Firebase refuses to deploy a trigger over them. They go up again now.');
  }
  if (left.length > 0) {
    warn(`${left.length} function(s) are FAILED and could not be checked or deleted here:`);
    bullets(left.map((name) => shellDeleteCommand(name, context)));
    info('  when "gcloud functions describe" says the Cloud Run service is not found, delete it as above.');
  }
  return removed;
};
