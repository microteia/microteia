#!/usr/bin/env node
/**
 * `npm run check [-- <arquivos>] [--list]` — o nível 1 do gate (#78): o retorno rápido enquanto se
 * trabalha. O plano vem de `planCheck` (`gate.mjs`); aqui só se descobre o que mudou e se executa.
 *
 * "O que mudou" é a mudança EM CURSO: o que não foi commitado (no índice, fora dele e não rastreado)
 * e, num branch, os commits dele que a `main` local ainda não tem. Não é "desde o upstream": a `main`
 * local costuma estar vários commits à frente do `origin/main`, com o trabalho de outras issues, e
 * reconferi-lo a cada correção era o custo que o `check` existe para cortar — esses commits passam
 * pelo `verify:full` no push. Com arquivos na linha de comando, são eles e só eles.
 *
 * Passar aqui NÃO libera o push: quem libera é o `verify:full`, sobre o commit, sem cache.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GUARD_PATTERN, TEST_ROOTS, isTestFile, planCheck } from './gate.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const git = (...args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

const MAIN = 'main';

const workBase = () => {
  const [branch] = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch === MAIN) return 'HEAD';
  try {
    return execFileSync('git', ['merge-base', 'HEAD', MAIN], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // Sem `main` local (clone raso, outro nome): fica só o que não foi commitado.
    return 'HEAD';
  }
};

const changedInProgress = () => [
  ...new Set([
    ...git('diff', '--name-only', workBase()),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]),
];

const guardTests = () =>
  git('ls-files', '-co', '--exclude-standard', ...TEST_ROOTS)
    .filter((path) => isTestFile(path) && existsSync(join(ROOT, path)))
    .filter((path) => GUARD_PATTERN.test(readFileSync(join(ROOT, path), 'utf8')));

const args = process.argv.slice(2);
const listOnly = args.includes('--list');
const explicit = args.filter((arg) => !arg.startsWith('--'));

const changed = explicit.length > 0 ? explicit : changedInProgress();
const deleted = changed.filter((path) => !existsSync(join(ROOT, path)));
const { steps, notes } = planCheck({ changed, deleted, guards: guardTests() });

if (steps.length === 0) {
  console.log('check: no change in progress — nothing to check.');
  process.exit(0);
}

console.log(`check: ${changed.length} changed file(s)${explicit.length > 0 ? ' (given)' : ' in progress'}.`);

if (listOnly) {
  for (const { label, cmd, args: stepArgs } of steps) {
    const shown = stepArgs.length > 12 ? [...stepArgs.slice(0, 12), `… (+${stepArgs.length - 12})`] : stepArgs;
    console.log(`  ${label}\n    ${cmd} ${shown.join(' ')}`);
  }
  for (const note of notes) console.log(`\nnote: ${note}`);
  process.exit(0);
}

const timings = [];
for (const { label, cmd, args: stepArgs } of steps) {
  console.log(`\n▸ ${label}`);
  const started = Date.now();
  const { status } = spawnSync(cmd, stepArgs, { cwd: ROOT, stdio: 'inherit' });
  const seconds = Math.round((Date.now() - started) / 1000);
  timings.push(`  ${status === 0 ? '✓' : '✗'} ${label} (${seconds}s)`);
  if (status !== 0) {
    console.error(`\ncheck: FAILED at "${label}".\n${timings.join('\n')}`);
    process.exit(status ?? 1);
  }
}

console.log(`\ncheck: passed.\n${timings.join('\n')}`);
for (const note of notes) console.log(`\nnote: ${note}`);
console.log('\nThis is fast feedback, not proof: the pre-push hook runs `npm run verify:full` on the commit.');
