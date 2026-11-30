import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  GUARD_PATTERN,
  RULES_PATHS,
  TEST_ROOTS,
  isTestFile,
  parsePrePushInput,
  planCheck,
  touchesRules,
  verifyFullSteps,
} from './gate.mjs';

/**
 * O gate em três níveis (#78). O que se guarda aqui é o que, quebrado, NÃO dá sintoma: um `check`
 * que deixa de rodar um guardião passa verde; um `verify:full` que diverge do CI aprova o push que o
 * CI reprova depois; um `lint` sem `--max-warnings 0` deixa o warning chegar à `main` — foi o que
 * aconteceu antes de a flag existir.
 */

const ROOT = join(__dirname, '..');
const read = (relative: string): string => readFileSync(join(ROOT, relative), 'utf8');

type Step = { label: string; cmd: string; args: string[] };
const commands = (steps: Step[]): string[] => steps.map(({ cmd, args }) => [cmd, ...args].join(' '));
const labels = (steps: Step[]): string[] => steps.map(({ label }) => label);
const stepFor = (steps: Step[], prefix: string): Step | undefined => steps.find(({ label }) => label.startsWith(prefix));

const GUARDS = ['scripts/deployLists.test.ts', 'src/sdk/sdkSurface.test.ts'];

describe('planCheck — o que o check roda para cada mudança', () => {
  it('sem mudança, não há plano', () => {
    expect(planCheck({ changed: [], guards: GUARDS }).steps).toEqual([]);
  });

  it('mudança só de documentação não compila nada, mas roda os guardiões', () => {
    const { steps } = planCheck({ changed: ['ARCHITECTURE.md'], guards: GUARDS });

    expect(labels(steps).some((label) => label.startsWith('tsc'))).toBe(false);
    expect(stepFor(steps, 'eslint')).toBeUndefined();
    expect(stepFor(steps, 'vitest related')?.args).toEqual(
      expect.arrayContaining(['related', '--run', 'ARCHITECTURE.md', ...GUARDS]),
    );
  });

  it('mudança só no backend compila functions e não a raiz', () => {
    const { steps } = planCheck({ changed: ['functions/src/domain/services/recordCreatedAt.ts'], guards: GUARDS });

    expect(labels(steps)).toContain('tsc -b functions');
    expect(labels(steps)).not.toContain('tsc -b --force');
    expect(stepFor(steps, 'build:sdk')).toBeUndefined();
  });

  it('o schema compartilhado compila os dois lados, porque o sync-schemas o copia para o backend', () => {
    const { steps } = planCheck({ changed: ['src/domain/schema/screen.ts'], guards: GUARDS });

    expect(labels(steps)).toEqual(expect.arrayContaining(['tsc -b --force', 'tsc -b functions', 'build:sdk', 'verify-extensions']));
  });

  it('mudança no SDK passa pelo build:sdk, o único que compila o tsconfig.sdk.json, mais estrito', () => {
    const { steps } = planCheck({ changed: ['src/sdk/node/compile.ts'], guards: GUARDS });

    expect(labels(steps)).toEqual(expect.arrayContaining(['tsc -b --force', 'build:sdk', 'verify-extensions']));
  });

  it('o lint SEMPRE leva --max-warnings 0, e só recebe .ts/.tsx que ainda existem', () => {
    const { steps } = planCheck({
      changed: ['src/a.ts', 'src/b.tsx', 'scripts/c.mjs', 'src/gone.ts', 'README.md'],
      deleted: ['src/gone.ts'],
      guards: GUARDS,
    });
    const lint = stepFor(steps, 'eslint');

    expect(lint?.args.join(' ')).toContain('--max-warnings 0');
    const args = lint?.args ?? [];
    expect(args.slice(args.indexOf('--no-warn-ignored') + 1)).toEqual(['src/a.ts', 'src/b.tsx']);
  });

  it('arquivo apagado ainda dispara o tsc — quem o importava quebrou —, mas não vai ao vitest related', () => {
    const { steps } = planCheck({ changed: ['src/gone.ts'], deleted: ['src/gone.ts'], guards: GUARDS });

    expect(labels(steps)).toContain('tsc -b --force');
    expect(stepFor(steps, 'vitest related')?.args).not.toContain('src/gone.ts');
  });

  it('a configuração do ESLint alterada relinta tudo', () => {
    const { steps } = planCheck({ changed: ['eslint.config.js'], guards: GUARDS });

    expect(stepFor(steps, 'eslint')?.args.at(-1)).toBe('.');
  });

  it.each(['package-lock.json', 'functions/package-lock.json', 'vitest.config.ts'])(
    'instalação ou configuração do vitest alterada (%s) roda a suíte inteira',
    (changed) => {
      const { steps } = planCheck({ changed: [changed], guards: GUARDS });

      expect(commands(steps)).toContain('npx vitest run');
      expect(stepFor(steps, 'vitest related')).toBeUndefined();
    },
  );

  it('o package.json sozinho NÃO roda a suíte inteira — o que ele quebra, um guardião confere', () => {
    const { steps } = planCheck({ changed: ['package.json'], guards: GUARDS });

    expect(stepFor(steps, 'vitest related')).toBeDefined();
  });

  it('nenhum gatilho de "rodar tudo" do vitest entra no related, ou ele vira a suíte inteira calado', () => {
    const { steps } = planCheck({
      changed: ['package.json', 'functions/package.json', 'vite.config.ts', 'src/a.ts'],
      guards: GUARDS,
    });
    const args = stepFor(steps, 'vitest related')?.args ?? [];

    expect(args).toContain('src/a.ts');
    expect(args.filter((arg) => /package\.json|vite\.config/.test(arg))).toEqual([]);
  });

  it('regra alterada vira lembrete do test:rules, que o check não roda', () => {
    expect(planCheck({ changed: ['firestore.rules'], guards: GUARDS }).notes.join()).toContain('test:rules');
    expect(planCheck({ changed: ['src/a.ts'], guards: GUARDS }).notes).toEqual([]);
  });
});

describe('verify:full — o mesmo que o CI, sem atalho', () => {
  it('roda exatamente os passos do ci.yml, na mesma ordem', () => {
    const ciRuns = [...read('.github/workflows/ci.yml').matchAll(/^\s+run: (npm .+)$/gm)].map((match) => match[1].trim());

    expect(commands(verifyFullSteps({ rulesChanged: false }))).toEqual(ciRuns);
  });

  it('acrescenta o test:rules só quando as regras mudaram', () => {
    expect(labels(verifyFullSteps({ rulesChanged: true })).at(-1)).toBe('test:rules');
    expect(labels(verifyFullSteps({ rulesChanged: false }))).not.toContain('test:rules');
  });

  it('nenhum passo usa cache', () => {
    expect(commands(verifyFullSteps({ rulesChanged: true })).join(' ')).not.toContain('cache');
  });

  it('npm run lint é o mais seguro: --max-warnings 0 e sem cache — é ele que o verify e o CI chamam', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

    expect(scripts.lint).toContain('--max-warnings 0');
    expect(scripts.lint).not.toContain('--cache');
    expect(scripts.verify).toContain('npm run lint');
  });

  it('os caminhos de regra são os mesmos que disparam o rules.yml', () => {
    const workflow = read('.github/workflows/rules.yml');
    const blocks = [...workflow.matchAll(/paths:\n((?:\s+- .+\n)+)/g)].map((match) =>
      [...match[1].matchAll(/- (.+)/g)].map((line) => line[1].trim()),
    );

    expect(blocks).toHaveLength(2);
    for (const paths of blocks) expect(paths).toEqual(RULES_PATHS);
    expect(touchesRules(['rules-tests/firestore/members.test.ts'])).toBe(true);
    expect(touchesRules(['src/firestore.rules.ts'])).toBe(false);
  });
});

describe('parsePrePushInput — o que o hook verifica', () => {
  const ZERO = '0'.repeat(40);
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);

  it('verifica o commit que sobe, com o sha remoto como base', () => {
    expect(parsePrePushInput(`refs/heads/main ${A} refs/heads/main ${B}\n`)).toEqual([{ sha: A, base: B }]);
  });

  it('branch novo não tem base no remoto', () => {
    expect(parsePrePushInput(`refs/heads/feat ${A} refs/heads/feat ${ZERO}\n`)).toEqual([{ sha: A, base: null }]);
  });

  it('ignora ref apagada, tag e ref que o remoto já tem', () => {
    const input = [
      `(delete) ${ZERO} refs/heads/old ${B}`,
      `refs/tags/kernel-9.300.0 ${A} refs/tags/kernel-9.300.0 ${ZERO}`,
      `refs/heads/main ${B} refs/heads/main ${B}`,
      '',
    ].join('\n');

    expect(parsePrePushInput(input)).toEqual([]);
  });

  it('o mesmo commit em duas refs é verificado uma vez', () => {
    expect(parsePrePushInput(`refs/heads/main ${A} refs/heads/main ${B}\nrefs/heads/x ${A} refs/heads/x ${ZERO}\n`)).toHaveLength(1);
  });
});

describe('guardiões e hook', () => {
  it('as raízes de teste são as do include do vitest.config.ts', () => {
    const include = [...read('vitest.config.ts').matchAll(/'([a-z]+)\/\*\*\/\*\.test\.tsx?'/g)].map((match) => `${match[1]}/`);

    expect([...new Set(include)].sort()).toEqual([...TEST_ROOTS].sort());
    expect(isTestFile('cli/src/vendor/release.test.ts')).toBe(true);
    expect(isTestFile('rules-tests/firestore/members.test.ts')).toBe(false);
  });

  it('reconhece como guardião o teste que lê o disco ou abre processo, e não o que só importa', () => {
    expect(GUARD_PATTERN.test(read('scripts/deployLists.test.ts'))).toBe(true);
    expect(GUARD_PATTERN.test(read('scripts/kernelVocabulary.test.ts'))).toBe(true);
    expect(GUARD_PATTERN.test("import source from './view.tsx?raw';")).toBe(true);
    expect(GUARD_PATTERN.test("const files = import.meta.glob('./*.ts');")).toBe(true);
    expect(GUARD_PATTERN.test("import { planCheck } from './gate.mjs';\nimport { describe } from 'vitest';")).toBe(false);
  });

  it('o pre-push é executável e chama o verify:full', () => {
    const hook = '.githooks/pre-push';

    expect(statSync(join(ROOT, hook)).mode & 0o111).not.toBe(0);
    expect(read(hook)).toContain('scripts/verify-full.mjs" --pre-push');
  });

  it('o npm install instala o hook', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

    expect(scripts.prepare).toBe('node scripts/install-hooks.mjs');
  });
});
