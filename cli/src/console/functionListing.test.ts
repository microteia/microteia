import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[][] = [];
const printed: string[] = [];
let answers: Array<{ code: number; stdout: string; stderr: string }> = [];

vi.mock('../shared/run.js', () => ({
  capture: async (_command: string, args: string[]) => {
    calls.push(args);
    return answers.shift() ?? { code: 1, stdout: '', stderr: 'no answer' };
  },
  sleep: async () => undefined,
}));

vi.mock('../shared/ui.js', () => {
  const record = (line: string): void => { printed.push(line); };
  return { blank: () => undefined, bullets: () => undefined, failure: record, info: record, pending: record, success: record, warn: record };
});

const { LISTING_ATTEMPTS, clearRegionOrphans, listDeployedFunctions } = await import('./regionOrphans.js');

const listing = JSON.stringify({
  status: 'success',
  result: [{ id: 'callAIProxy', region: 'southamerica-east1', hash: 'abc', state: 'ACTIVE', platform: 'gcfv2' }],
});

beforeEach(() => {
  calls.length = 0;
  printed.length = 0;
  answers = [];
});

/**
 * #99: uma listagem que falhou uma vez, sem que nada dissesse, desligou a confirmação da política de
 * repetição de seis gatilhos novos. No dia seguinte a mesma pergunta respondeu as 110 functions.
 */
describe('a listagem das functions do projeto', () => {
  it('pergunta de novo antes de desistir, e a resposta seguinte vale', async () => {
    answers = [{ code: 2, stdout: '', stderr: 'Error: Request timed out' }, { code: 0, stdout: listing, stderr: '' }];

    const functions = await listDeployedFunctions('acme');

    expect(calls).toHaveLength(2);
    expect(functions?.map((entry) => entry.name)).toEqual(['callAIProxy']);
    expect(printed.join('\n')).not.toContain('could not read');
  });

  it('desiste depois das tentativas e diz o motivo, em vez de devolver null calado', async () => {
    answers = Array.from({ length: LISTING_ATTEMPTS }, () => ({ code: 2, stdout: '', stderr: 'Error: Request timed out' }));

    expect(await listDeployedFunctions('acme')).toBeNull();
    expect(calls).toHaveLength(LISTING_ATTEMPTS);
    expect(printed.join('\n')).toContain('could not read the functions this project runs');
    expect(printed.join('\n')).toContain('Error: Request timed out');
  });

  it('uma resposta que não é JSON conta como falha, com o motivo', async () => {
    answers = Array.from({ length: LISTING_ATTEMPTS }, () => ({ code: 0, stdout: 'Update available', stderr: '' }));

    expect(await listDeployedFunctions('acme')).toBeNull();
    expect(printed.join('\n')).toContain('the answer was not JSON');
  });

  it('sem a listagem, quem vai deployar ouve que nada será forçado', async () => {
    expect(await clearRegionOrphans('acme', ['callAIProxy'], 'southamerica-east1', true, null)).toBeNull();
    expect(printed.join('\n')).toContain('nothing is deployed with');
  });
});
