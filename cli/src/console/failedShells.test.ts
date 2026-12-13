import { describe, expect, it, vi } from 'vitest';

vi.mock('../shared/ui.js', () => ({
  bullets: () => undefined,
  info: () => undefined,
  success: () => undefined,
  warn: () => undefined,
}));

const { clearFailedShells, failedInRun, isShell, removeShell } = await import('./failedShells.js');
type DeployedFunction = import('./regionOrphans.js').DeployedFunction;

const entry = (name: string, state: string, region = 'southamerica-east1'): DeployedFunction =>
  ({ name, region, state, hash: null, platform: 'gcfv2' });

/** O `gcloud functions describe --format=json` da casca que o curatino teve (#140), resumido. */
const shellDescribe = JSON.stringify({
  name: 'projects/acme/locations/southamerica-east1/functions/parsePushEmail',
  state: 'FAILED',
  stateMessages: [
    { severity: 'ERROR', type: 'CloudRunServiceNotFound', message: 'Cloud Run service … was not found.' },
    { severity: 'ERROR', type: 'EventarcTriggerNotFound', message: 'Eventarc trigger … was not found.' },
  ],
});

/** Uma atualização recusada: FAILED, mas a revisão anterior continua servindo. */
const failedUpdateDescribe = JSON.stringify({
  state: 'FAILED',
  stateMessages: [{ severity: 'ERROR', type: 'DeploymentFailed', message: 'Container Healthcheck failed.' }],
});

const fakeGcloud = (describe: { code: number; stdout: string }, deleteCode = 0) => {
  const calls: string[][] = [];
  const gcloud = async (args: string[]) => {
    calls.push(args);
    if (args[1] === 'describe') return { ...describe, stderr: '' };
    return { code: deleteCode, stdout: '', stderr: '' };
  };
  return { calls, gcloud };
};

const context = (gcloud: (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>) =>
  ({ projectId: 'acme', region: 'southamerica-east1', gcloud });

describe('a casca que uma criação recusada deixa no projeto (#140)', () => {
  it('só olha as functions desta execução, em FAILED, na região do pacote', () => {
    const listing = [
      entry('parsePushEmail', 'FAILED'),
      entry('agentMcp', 'ACTIVE'),
      entry('otherOne', 'FAILED'),
      entry('oldRegion', 'FAILED', 'us-central1'),
    ];
    expect(failedInRun(listing, ['parsePushEmail', 'agentMcp', 'oldRegion'], 'southamerica-east1'))
      .toEqual(['parsePushEmail']);
    expect(failedInRun(null, ['parsePushEmail'], 'southamerica-east1')).toEqual([]);
  });

  it('é casca só quando o Google diz que não há serviço atrás', () => {
    expect(isShell(shellDescribe)).toBe(true);
    expect(isShell(failedUpdateDescribe)).toBe(false);
    expect(isShell(JSON.stringify({ state: 'ACTIVE', stateMessages: [{ type: 'CloudRunServiceNotFound' }] }))).toBe(false);
    expect(isShell('not json')).toBe(false);
  });

  it('apaga a casca, na região e no projeto dela', async () => {
    const { calls, gcloud } = fakeGcloud({ code: 0, stdout: shellDescribe });
    expect(await removeShell('parsePushEmail', context(gcloud))).toBe('removed');
    expect(calls[1]).toEqual([
      'functions', 'delete', 'parsePushEmail', '--region=southamerica-east1', '--project=acme', '--quiet',
    ]);
  });

  it('nunca apaga uma atualização recusada, que ainda serve a revisão anterior', async () => {
    const { calls, gcloud } = fakeGcloud({ code: 0, stdout: failedUpdateDescribe });
    expect(await removeShell('parsePushEmail', context(gcloud))).toBe('not-a-shell');
    expect(calls).toHaveLength(1);
  });

  it('sem conseguir ler, não apaga nada', async () => {
    const { calls, gcloud } = fakeGcloud({ code: 1, stdout: '' });
    expect(await removeShell('parsePushEmail', context(gcloud))).toBe('unreadable');
    expect(calls).toHaveLength(1);
  });

  it('a varredura antes do deploy devolve só as que apagou', async () => {
    const { gcloud } = fakeGcloud({ code: 0, stdout: shellDescribe });
    const removed = await clearFailedShells(
      ['parsePushEmail', 'agentMcp'],
      [entry('parsePushEmail', 'FAILED'), entry('agentMcp', 'ACTIVE')],
      context(gcloud),
    );
    expect(removed).toEqual(['parsePushEmail']);
  });
});
