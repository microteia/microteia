#!/usr/bin/env node
/**
 * `prepare` — ativa os hooks versionados em `.githooks/` (#78) a cada `npm install` da raiz.
 *
 * O hook não pode depender de alguém lembrar de instalá-lo, pelo mesmo motivo que o gate não pode
 * depender de alguém lembrar de rodá-lo. Mas a configuração de git é de quem trabalha: um
 * `core.hooksPath` já apontado para outro lugar, ou um hook escrito à mão em `.git/hooks/`, não é
 * sobreposto — sobrepor desligaria o hook da pessoa em silêncio. Avisa e segue.
 *
 * Fora de um checkout (o pacote extraído, um tarball) e no CI, não faz nada.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = '.githooks';

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

if (process.env.CI || !existsSync(join(ROOT, HOOKS)) || git('rev-parse', '--is-inside-work-tree') !== 'true') {
  process.exit(0);
}

const current = git('config', '--get', 'core.hooksPath');
if (current === HOOKS) process.exit(0);

if (current) {
  console.warn(`install-hooks: core.hooksPath is "${current}" — left as is, so the pre-push quality gate in ${HOOKS}/ is NOT active. Run \`npm run verify:full\` before pushing, or point your hooks at it.`);
  process.exit(0);
}

const common = git('rev-parse', '--git-common-dir');
const legacyDir = common && join(isAbsolute(common) ? common : join(ROOT, common), 'hooks');
const ownHooks = legacyDir && existsSync(legacyDir) ? readdirSync(legacyDir).filter((name) => !name.endsWith('.sample')) : [];
if (ownHooks.length > 0) {
  console.warn(`install-hooks: .git/hooks has your own hooks (${ownHooks.join(', ')}) — not replacing them, so the pre-push quality gate in ${HOOKS}/ is NOT active. Run \`npm run verify:full\` before pushing.`);
  process.exit(0);
}

git('config', 'core.hooksPath', HOOKS);
console.log(`install-hooks: pre-push quality gate active (${HOOKS}/pre-push runs \`npm run verify:full\`).`);
