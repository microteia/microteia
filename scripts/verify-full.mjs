#!/usr/bin/env node
/**
 * `npm run verify:full [-- <rev>] [--force]` — o nível 2 do gate (#78): o mesmo que o CI roda, sem
 * cache, sobre um COMMIT. Chamado com `--pre-push` pelo `.githooks/pre-push`, lê da entrada padrão o
 * que o git está empurrando.
 *
 * Duas decisões que não são óbvias:
 *
 * - Roda num `git worktree` temporário, não na árvore de trabalho. Outras sessões editam este checkout
 *   em paralelo, e a rodada leva ~13 min: verificar a árvore provaria o rascunho de alguém, não o que
 *   sobe. O worktree também é um checkout LIMPO, como o do CI — o que só existe porque não foi
 *   commitado aparece aqui, e não no CI.
 * - Carimba a ÁRVORE do commit verificado em `<git common dir>/microteia-verified/`. Empurrar de novo o
 *   mesmo conteúdo (outro branch, a mesma árvore com outra mensagem) não repete a rodada.
 *
 * `git push --no-verify` continua sendo a saída explícita; o CI segue como última linha.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parsePrePushInput, touchesRules, verifyFullSteps } from './gate.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * O hook roda com variáveis `GIT_*` que apontam para o repositório principal. Herdadas pelos passos,
 * um `git ls-files` dentro do worktree (o guardião do vocabulário do kernel usa um) leria o índice
 * DAQUI, e o teste conferiria a árvore errada.
 */
const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX|COMMON_DIR)$/.test(key),
    ),
  );

const git = (args, options = {}) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();

const tryGit = (args) => {
  try {
    return git(args);
  } catch {
    return null;
  }
};

/**
 * As `node_modules` que o worktree empresta — instalar de novo levaria minutos. Vêm deste checkout ou,
 * quando o push sai de um worktree sem instalação própria, do checkout principal.
 */
const NODE_MODULES = ['node_modules', 'functions/node_modules'];

const lendModules = (dir) => {
  const common = git(['rev-parse', '--git-common-dir']);
  const main = dirname(isAbsolute(common) ? common : join(ROOT, common));
  for (const modules of NODE_MODULES) {
    const source = [ROOT, main].map((checkout) => join(checkout, modules)).find((path) => existsSync(path));
    if (source) symlinkSync(source, join(dir, modules), 'dir');
  }
};

const stampDir = () => {
  const common = git(['rev-parse', '--git-common-dir']);
  return join(isAbsolute(common) ? common : join(ROOT, common), 'microteia-verified');
};

const baseFor = (sha, remoteSha) => {
  if (remoteSha && tryGit(['cat-file', '-e', `${remoteSha}^{commit}`]) !== null) return remoteSha;
  for (const ref of ['@{upstream}', 'origin/main']) {
    const base = tryGit(['merge-base', sha, ref]);
    if (base) return base;
  }
  return null;
};

const rulesChangedBetween = (base, sha) => {
  // Sem base conhecida, não há como provar que as regras ficaram de fora: roda.
  if (!base) return true;
  return touchesRules(git(['diff', '--name-only', base, sha]).split('\n').filter(Boolean));
};

const runSteps = (cwd, steps) => {
  const timings = [];
  for (const { label, cmd, args } of steps) {
    console.log(`\n▸ verify:full — ${label}`);
    const started = Date.now();
    const { status } = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: cleanEnv() });
    const seconds = Math.round((Date.now() - started) / 1000);
    timings.push(`  ${status === 0 ? '✓' : '✗'} ${label} (${seconds}s)`);
    if (status !== 0) return { ok: false, label, timings };
  }
  return { ok: true, timings };
};

const verifyCommit = ({ sha, base }, force) => {
  const commit = git(['rev-parse', `${sha}^{commit}`]);
  const tree = git(['rev-parse', `${commit}^{tree}`]);
  const stamp = join(stampDir(), tree);
  const short = commit.slice(0, 8);

  if (!force && existsSync(stamp)) {
    console.log(`verify:full: ${short} — this tree already passed (${JSON.parse(readFileSync(stamp, 'utf8')).verifiedAt}).`);
    return true;
  }

  const rulesChanged = rulesChangedBetween(baseFor(commit, base), commit);
  const steps = verifyFullSteps({ rulesChanged });
  const dir = mkdtempSync(join(tmpdir(), `microteia-verify-${short}-`));

  console.log(`verify:full: checking ${short} in a clean worktree (${dir}).`);
  console.log(`  steps: ${steps.map(({ label }) => label).join(' → ')}`);

  try {
    git(['worktree', 'add', '--detach', dir, commit]);
    lendModules(dir);

    const result = runSteps(dir, steps);
    if (!result.ok) {
      console.error(`\nverify:full: ${short} FAILED at "${result.label}".\n${result.timings.join('\n')}`);
      return false;
    }

    mkdirSync(dirname(stamp), { recursive: true });
    writeFileSync(stamp, JSON.stringify({ commit, verifiedAt: new Date().toISOString(), steps: steps.map(({ label }) => label) }));
    console.log(`\nverify:full: ${short} passed.\n${result.timings.join('\n')}`);
    return true;
  } finally {
    tryGit(['worktree', 'remove', '--force', dir]);
    rmSync(dir, { recursive: true, force: true });
    tryGit(['worktree', 'prune']);
  }
};

const args = process.argv.slice(2);
const force = args.includes('--force');
const prePush = args.includes('--pre-push');

const targets = prePush
  ? parsePrePushInput(readFileSync(0, 'utf8'))
  : [{ sha: args.find((arg) => !arg.startsWith('--')) ?? 'HEAD', base: null }];

if (targets.length === 0) process.exit(0);

for (const target of targets) {
  if (!verifyCommit(target, force)) {
    if (prePush) {
      console.error('\nPush refused by the quality gate. Fix it and push again — or, deliberately, `git push --no-verify` (CI still runs).');
    }
    process.exit(1);
  }
}
