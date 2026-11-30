/**
 * O gate de qualidade em três níveis (#78) — a parte que DECIDE, sem tocar em disco nem em processo.
 *
 * Rodar tudo a cada correção custava ~13 min por rodada (a suíte inteira sozinha, 8,6 min), e mesmo
 * assim nada garantia a rodada completa antes do push: ela dependia de alguém lembrar. A divisão é:
 *
 * 1. `npm run check` — enquanto se trabalha. Roda só o que os arquivos alterados podem quebrar. É
 *    retorno rápido, não prova: nunca carimba um commit como verificado.
 * 2. `npm run verify:full` — antes do push, cobrado pelo hook `pre-push`. É o MESMO que o CI roda, sem
 *    cache, sobre o commit que vai subir.
 * 3. O CI, sem mudança.
 *
 * `check.mjs` e `verify-full.mjs` são a casca de I/O em volta destas funções, que é o que o teste
 * exercita.
 */

/** O que o `include` do `vitest.config.ts` alcança — `gate.test.ts` reprova a divergência. */
export const TEST_ROOTS = ['src/', 'functions/', 'scripts/', 'cli/'];

export const isTestFile = (path) =>
  /\.test\.tsx?$/.test(path) && TEST_ROOTS.some((root) => path.startsWith(root));

/**
 * O teste que LÊ o disco ou abre um processo em vez de importar.
 *
 * O `vitest related` segue o grafo de imports, e este teste não está nele: o guardião do catálogo de
 * mensagens, o dos `.json` das extensões, o da superfície do SDK, o dos históricos, o do vocabulário
 * do kernel. São justamente os que pegam o erro que atravessa arquivos. Por isso o `check` roda todos,
 * e a lista é descoberta pelo CONTEÚDO a cada execução — uma lista escrita à mão envelheceria calada
 * no primeiro guardião novo.
 */
export const GUARD_PATTERN =
  /from\s+['"](node:)?(fs|fs\/promises|child_process)['"]|require\(\s*['"](node:)?(fs|child_process)['"]\s*\)|import\.meta\.glob|\?raw['"]/;

/** Os caminhos que disparam o `rules.yml` no CI — `gate.test.ts` confere contra o workflow. */
export const RULES_PATHS = [
  'firestore.rules',
  'storage.rules',
  'rules-tests/**',
  'vitest.rules.config.ts',
  'firebase.json',
  '.github/workflows/rules.yml',
];

const matchesPathPattern = (path, pattern) =>
  pattern.endsWith('/**') ? path.startsWith(pattern.slice(0, -2)) : path === pattern;

export const touchesRules = (paths) =>
  paths.some((path) => RULES_PATHS.some((pattern) => matchesPathPattern(path, pattern)));

/**
 * Mudou a INSTALAÇÃO ou a configuração do próprio vitest: aí o grafo de imports não diz nada sobre
 * quem pode quebrar, e só a suíte inteira responde. O `package.json` sozinho não entra — ele muda a
 * cada grupo `deploy:*`, e quem confere isso é um guardião, que o `check` já roda.
 */
const FULL_SUITE_TRIGGERS = [
  'package-lock.json',
  'functions/package-lock.json',
  'vitest.config.ts',
];

const ROOT_TYPECHECK = /^(src|cli|examples)\/|^tsconfig[^/]*\.json$|^vite\.config\.ts$|^package-lock\.json$/;

/** O backend, e o que é COPIADO para ele pelo `sync-schemas`. */
const FUNCTIONS_TYPECHECK =
  /^functions\/|^src\/domain\/schema\/|^src\/domain\/entities\/entitySchemas\.ts$/;

/**
 * O que entra no SDK ou nos `.json` das extensões. O `tsconfig.sdk.json` é mais estrito que o da raiz,
 * e só o `build:sdk` o compila: um erro de tipo em `src/sdk/` passa no `tsc -b` da raiz.
 */
const SDK_BUILD =
  /^src\/(sdk|domain|plugins)\/|^src\/presentation\/shared\/extensions\/|^examples\/|^extension-templates\/|^tsconfig\.sdk\.json$|^scripts\/(build-sdk|export-extensions|export-host-types)\.mjs$/;

const LINTABLE = /\.(ts|tsx)$/;

/**
 * O `forceRerunTriggers` padrão do vitest: um destes na lista do `related` faz ele rodar a suíte
 * INTEIRA, calado — foi o que transformou o primeiro `check` em 10 minutos. O que eles quebram já está
 * coberto por outro caminho: o `package.json` por guardião, o `vitest.config.ts` por
 * `FULL_SUITE_TRIGGERS`, o `vite.config.ts` pelo `tsc` da raiz.
 */
const RERUN_ALL_TRIGGER = /(^|\/)package\.json$|(^|\/)vitest\.config\.[^/]+$|(^|\/)vite\.config\.[^/]+$/;

const step = (label, cmd, args) => ({ label, cmd, args });

/**
 * O plano do `npm run check`.
 *
 * `changed` são todos os caminhos alterados, inclusive os apagados — um arquivo apagado ainda decide
 * que o `tsc` roda, porque quem o importava quebrou. `deleted` diz quais deles não existem mais, e
 * esses não vão ao ESLint nem ao `vitest related`, que exigem o arquivo.
 *
 * A ordem vai do barato ao caro, porque o primeiro passo que falha encerra o `check`.
 */
export function planCheck({ changed, deleted = [], guards = [] }) {
  const notes = [];
  if (changed.length === 0) return { steps: [], notes };

  const gone = new Set(deleted);
  const present = changed.filter((path) => !gone.has(path));
  const any = (pattern) => changed.some((path) => pattern.test(path));

  const steps = [step('verify-schemas', 'node', ['scripts/sync-schemas.cjs', '--check'])];

  // O `--max-warnings 0` vale em TODO nível: antes dele, o problema de lint aparecia depois. O cache
  // só evita reler o arquivo que não mudou — e a configuração não usa regra que dependa de tipo, então
  // o resultado de um arquivo não depende de outro.
  const lintArgs = ['eslint', '--cache', '--cache-location', 'node_modules/.cache/eslint-check/', '--max-warnings', '0', '--no-warn-ignored'];
  if (changed.includes('eslint.config.js')) {
    steps.push(step('eslint (all, cached)', 'npx', [...lintArgs, '.']));
  } else {
    const lintable = present.filter((path) => LINTABLE.test(path));
    if (lintable.length > 0) steps.push(step(`eslint (${lintable.length} files, cached)`, 'npx', [...lintArgs, ...lintable]));
  }

  steps.push(step('verify-messages', 'node', ['scripts/verify-messages.cjs']));
  steps.push(step('build:host-types', 'node', ['scripts/export-host-types.mjs']));

  if (any(ROOT_TYPECHECK)) steps.push(step('tsc -b --force', 'npx', ['tsc', '-b', '--force']));
  if (any(FUNCTIONS_TYPECHECK)) steps.push(step('tsc -b functions', 'npx', ['tsc', '-b', 'functions']));
  if (any(SDK_BUILD)) {
    steps.push(step('build:sdk', 'node', ['scripts/build-sdk.mjs']));
    steps.push(step('verify-extensions', 'node', ['scripts/export-extensions.mjs', '--check']));
  }

  if (changed.some((path) => FULL_SUITE_TRIGGERS.includes(path))) {
    steps.push(step('vitest (full suite: the test setup changed)', 'npx', ['vitest', 'run']));
  } else {
    const related = present.filter((path) => !RERUN_ALL_TRIGGER.test(path));
    const targets = [...new Set([...related, ...guards])];
    steps.push(
      step(
        `vitest related (${related.length} changed + ${guards.length} guards)`,
        'npx',
        ['vitest', 'related', '--run', '--passWithNoTests', ...targets],
      ),
    );
  }

  if (touchesRules(changed)) {
    notes.push('The Security Rules changed: `npm run test:rules` is not part of `check` (it needs a JDK); `verify:full` runs it before the push.');
  }

  return { steps, notes };
}

/**
 * O `verify:full`: exatamente os passos do `ci.yml`, na mesma ordem — `gate.test.ts` reprova a
 * divergência. O `build:host-types` vem antes do `verify` pelo mesmo motivo que lá: `sdk/` é gerado, e
 * num checkout limpo (o worktree é um) ele não existe quando o `typecheck` das extensões o procura.
 */
export function verifyFullSteps({ rulesChanged }) {
  const steps = [
    step('build:host-types', 'npm', ['run', 'build:host-types']),
    step('verify', 'npm', ['run', 'verify']),
    step('test', 'npm', ['test']),
    step('build:functions', 'npm', ['run', 'build:functions']),
  ];
  if (rulesChanged) steps.push(step('test:rules', 'npm', ['run', 'test:rules']));
  return steps;
}

const ZERO_SHA = /^0+$/;

/**
 * O que o git entrega ao `pre-push` na entrada padrão: uma linha por ref,
 * `<ref local> <sha local> <ref remota> <sha remoto>`.
 *
 * Ref apagada (sha local zerado) ou que o remoto já tem não tem o que verificar. Tag também fica de fora: ela é empurrada
 * depois do commit que marca, e é o push DESSE commit que passa pelo gate. O sha remoto, quando
 * existe, é a base exata do que está subindo.
 */
export function parsePrePushInput(text) {
  const targets = new Map();
  for (const line of text.split('\n')) {
    const [localRef, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO_SHA.test(localSha) || localRef.startsWith('refs/tags/') || localSha === remoteSha) continue;
    if (!targets.has(localSha)) {
      targets.set(localSha, { sha: localSha, base: remoteSha && !ZERO_SHA.test(remoteSha) ? remoteSha : null });
    }
  }
  return [...targets.values()];
}
