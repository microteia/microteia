import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[][] = [];
let respond: (args: string[]) => { code: number; stdout: string; stderr: string } = () => ({ code: 0, stdout: '', stderr: '' });

vi.mock('../shared/run.js', () => ({
  capture: async (_command: string, args: string[]) => {
    calls.push(args);
    return respond(args);
  },
  sleep: async () => undefined,
}));

vi.mock('../shared/ui.js', () => ({
  blank: () => undefined,
  failure: () => undefined,
  info: () => undefined,
  pending: () => undefined,
  success: () => undefined,
}));

const {
  batchesOf,
  deployFunctionList,
  newlyRetried,
  succeededIn,
  withoutFunctionsPredeploy,
} = await import('./deployFunctions.js');

const options = {
  projectId: 'acme',
  cwd: '/install',
  delaySeconds: 0,
  force: false,
  standingCopies: new Set<string>(),
  config: '/install/firebase.functions-deploy.json',
};

/** O que o `firebase` escreve ao terminar bem cada function (`release/fabricator.js`). */
const successLine = (name: string, op = 'update'): string =>
  `\u001b[1m\u001b[32mfunctions[${name}(southamerica-east1)]\u001b[39m\u001b[22m Successful ${op} operation.`;

const onlyOf = (args: string[]): string[] =>
  args[args.indexOf('--only') + 1].split(',').map((entry) => entry.replace('functions:', ''));

const forced = (args: string[]): string[] => [...onlyOf(args), args.includes('--force') ? 'force' : ''];

const refusal = 'Error: Pass the --force option to deploy functions with a failure policy';

/** O aviso que o `firebase` imprime antes da recusa (`prompts.js`), com a cor e o rótulo dele. */
const retryWarning = (names: string[]): string =>
  '\u001b[33m\u001b[1m⚠  functions:\u001b[22m\u001b[39m The following functions will newly be retried in case of failure: '
  + `\u001b[1m${names.map((name) => `${name}(southamerica-east1)`).join(', ')}\u001b[22m. Retried executions are billed`
  + ' as any other execution, and functions are retried repeatedly until they either successfully execute.';

/**
 * O `firebase` diante de functions que passam a ter `retry`: recusa o comando inteiro, sem deployar
 * nada, enquanto ele tiver alguma delas e não tiver `--force`.
 */
const retryRefusal = (newlyRetried: string[]) => (args: string[]) => {
  const names = onlyOf(args);
  const pending = names.filter((name) => newlyRetried.includes(name));
  if (pending.length > 0 && !args.includes('--force')) {
    return { code: 1, stdout: `${retryWarning(pending)}\n${refusal}`, stderr: '' };
  }
  return { code: 0, stdout: names.map((name) => successLine(name)).join('\n'), stderr: '' };
};

beforeEach(() => {
  calls.length = 0;
  respond = () => ({ code: 0, stdout: '', stderr: '' });
});

describe('a leitura de quem subiu num lote que terminou em erro', () => {
  it('lê a linha de sucesso do firebase, atravessando a cor do terminal', () => {
    const output = [successLine('a'), successLine('b', 'create'), 'Error: failed to update function c'].join('\n');
    expect(succeededIn(output, ['a', 'b', 'c'])).toEqual(['a', 'b']);
  });

  it('não conta function que não estava no lote', () => {
    expect(succeededIn(successLine('outra'), ['a'])).toEqual([]);
  });

  it('não confunde a falha com sucesso', () => {
    expect(succeededIn('functions[a(southamerica-east1)]: Deployment error.', ['a'])).toEqual([]);
  });
});

describe('as functions que a recusa da política de repetição nomeia', () => {
  it('lê o aviso do firebase, atravessando cor, quebra de linha e codebase', () => {
    const output = `${retryWarning(['b'])}\n`.replace('b(southamerica-east1)', 'b(southamerica-east1),\n custom:c(us-central1)');
    expect(newlyRetried(output, ['a', 'b', 'c'])).toEqual(['b', 'c']);
  });

  it('sem o aviso, não nomeia ninguém', () => {
    expect(newlyRetried(refusal, ['a', 'b'])).toEqual([]);
  });
});

describe('a divisão em lotes', () => {
  it('corta na ordem, com o resto no último', () => {
    expect(batchesOf(['a', 'b', 'c', 'd', 'e'], 2)).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
  });

  it('trata tamanho inválido como uma a uma', () => {
    expect(batchesOf(['a', 'b'], 0)).toEqual([['a'], ['b']]);
    expect(batchesOf(['a', 'b'], Number.NaN)).toEqual([['a'], ['b']]);
  });
});

describe('o firebase.json do deploy de functions', () => {
  it('tira o predeploy e mantém o resto', () => {
    const original = JSON.stringify({
      functions: { source: 'functions', ignore: ['node_modules'], predeploy: ['npm run build'] },
      hosting: { public: 'dist' },
    });
    expect(JSON.parse(withoutFunctionsPredeploy(original))).toEqual({
      functions: { source: 'functions', ignore: ['node_modules'] },
      hosting: { public: 'dist' },
    });
  });

  it('serve a forma de lista, com vários codebases', () => {
    const original = JSON.stringify({ functions: [{ source: 'a', predeploy: ['x'] }, { source: 'b' }] });
    expect(JSON.parse(withoutFunctionsPredeploy(original))).toEqual({ functions: [{ source: 'a' }, { source: 'b' }] });
  });
});

describe('o deploy em lotes', () => {
  it('sobe o lote num comando só, com a configuração sem predeploy', async () => {
    const report = await deployFunctionList(['a', 'b', 'c'], { ...options, batchSize: 3 });

    expect(calls).toHaveLength(1);
    expect(onlyOf(calls[0])).toEqual(['a', 'b', 'c']);
    expect(calls[0]).toContain('--config');
    expect(report.deployed).toEqual(['a', 'b', 'c']);
    expect(report.failed).toEqual([]);
  });

  it('tenta sozinha só a function que o lote não subiu', async () => {
    respond = (args) => {
      const names = onlyOf(args);
      if (names.length > 1) {
        return { code: 1, stdout: [successLine('a'), successLine('c'), 'Error: HTTP Error: 429, quota'].join('\n'), stderr: '' };
      }
      return { code: 0, stdout: successLine(names[0]), stderr: '' };
    };

    const report = await deployFunctionList(['a', 'b', 'c'], { ...options, batchSize: 3 });

    expect(calls.map(onlyOf)).toEqual([['a', 'b', 'c'], ['b']]);
    expect(report.deployed.sort()).toEqual(['a', 'b', 'c']);
  });

  it('sem o aviso que nomeia as functions, o lote recusado cai no caminho de uma a uma, que confirma a política', async () => {
    respond = (args) => {
      const names = onlyOf(args);
      if (names.length > 1) return { code: 1, stdout: refusal, stderr: '' };
      if (names[0] === 'b' && !args.includes('--force')) return { code: 1, stdout: refusal, stderr: '' };
      return { code: 0, stdout: successLine(names[0]), stderr: '' };
    };

    const report = await deployFunctionList(['a', 'b'], { ...options, batchSize: 2 });

    expect(calls.map(forced)).toEqual([
      ['a', 'b', ''],
      ['a', ''],
      ['b', ''],
      ['b', 'force'],
    ]);
    expect(report.deployed).toEqual(['a', 'b']);
  });

  it('um lote recusado só pela política de repetição força as nomeadas num comando e sobe o resto noutro (#83)', async () => {
    respond = retryRefusal(['b', 'd']);

    const report = await deployFunctionList(['a', 'b', 'c', 'd'], { ...options, batchSize: 4 });

    expect(calls.map(forced)).toEqual([
      ['a', 'b', 'c', 'd', ''],
      ['b', 'd', 'force'],
      ['a', 'c', ''],
    ]);
    expect(report.deployed.sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(report.failed).toEqual([]);
  });

  it('a que tem cópia em outra região não é forçada: segue sozinha e falha com a dica de --prune', async () => {
    respond = retryRefusal(['b', 'd']);

    const report = await deployFunctionList(
      ['a', 'b', 'c', 'd'],
      { ...options, batchSize: 4, standingCopies: new Set(['d']) },
    );

    expect(calls.map(forced)).toEqual([
      ['a', 'b', 'c', 'd', ''],
      ['b', 'force'],
      ['a', 'c', ''],
      ['d', ''],
    ]);
    expect(report.deployed.sort()).toEqual(['a', 'b', 'c']);
    expect(report.failed.map((entry) => [entry.name, entry.terminal])).toEqual([['d', true]]);
  });

  it('sem saber das cópias em outra região, nada é forçado', async () => {
    respond = retryRefusal(['b']);

    const report = await deployFunctionList(['a', 'b'], { ...options, batchSize: 2, standingCopies: null });

    expect(calls.map(forced)).toEqual([['a', 'b', ''], ['a', ''], ['b', '']]);
    expect(report.failed.map((entry) => entry.name)).toEqual(['b']);
    expect(report.failed[0].hint.join(' ')).toContain('firebase functions:list --project acme --json');
  });

  it('uma única function sem retry que sobra no lote vai direto ao caminho de uma a uma', async () => {
    respond = retryRefusal(['b']);

    await deployFunctionList(['a', 'b'], { ...options, batchSize: 2 });

    expect(calls.map(forced)).toEqual([['a', 'b', ''], ['b', 'force'], ['a', '']]);
  });

  it('com lote de um, é o deploy uma a uma de sempre', async () => {
    await deployFunctionList(['a', 'b'], { ...options, batchSize: 1 });
    expect(calls.map(onlyOf)).toEqual([['a'], ['b']]);
  });
  /**
   * O caso do curatino (#140): o lote esbarra na cota, a criação deixa a function em FAILED sem serviço,
   * e a tentativa sozinha, segundos depois, recebe a recusa "HTTPS → gatilho". Ali ela é apagada e
   * sobe de novo, na mesma execução.
   */
  it('apaga a casca que a recusa denuncia e sobe a function de novo, na mesma passada (#140)', async () => {
    const httpsRefusal = 'Error: [p(southamerica-east1)] Changing from an HTTPS function to a background triggered'
      + ' function is not allowed. Please delete your function and create a new one instead.';
    let refused = false;
    respond = (args) => {
      const names = onlyOf(args);
      if (names.length > 1) {
        return { code: 1, stdout: [successLine('a'), 'Container Healthcheck failed. Quota exceeded for total allowable CPU per project per region.'].join('\n'), stderr: '' };
      }
      if (!refused) {
        refused = true;
        return { code: 1, stdout: httpsRefusal, stderr: '' };
      }
      return { code: 0, stdout: successLine(names[0], 'create'), stderr: '' };
    };
    const gcloudCalls: string[][] = [];
    const shells = {
      projectId: 'acme',
      region: 'southamerica-east1',
      gcloud: async (args: string[]) => {
        gcloudCalls.push(args);
        const stdout = args[1] === 'describe'
          ? JSON.stringify({ state: 'FAILED', stateMessages: [{ type: 'CloudRunServiceNotFound' }] })
          : '';
        return { code: 0, stdout, stderr: '' };
      },
    };

    const report = await deployFunctionList(['a', 'p'], { ...options, batchSize: 2, shells });

    expect(calls.map(onlyOf)).toEqual([['a', 'p'], ['p'], ['p']]);
    expect(gcloudCalls.map((args) => args[1])).toEqual(['describe', 'delete']);
    expect(report.deployed).toEqual(['a', 'p']);
    expect(report.failed).toEqual([]);
    expect(report.notices.join(' ')).toContain('CpuAllocPerProjectRegion');
  });

  it('sem como conferir a casca, a recusa é definitiva e não volta na segunda passada', async () => {
    respond = () => ({ code: 1, stdout: 'Error: Changing from an HTTPS function to a background triggered function is not allowed.', stderr: '' });

    const report = await deployFunctionList(['p'], { ...options, batchSize: 1 });

    expect(calls).toHaveLength(1);
    expect(report.failed.map((entry) => [entry.name, entry.terminal])).toEqual([['p', true]]);
  });
});
