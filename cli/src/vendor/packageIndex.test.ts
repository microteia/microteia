import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { repoRoot } from '../shared/paths.js';
import { exportedFunctionModules, exportedFunctionNames } from '../kernel/manifest.js';
import { INIT_FIREBASE_MODULE, packageFunctionsIndexJs } from './packageTemplates.js';

/**
 * O `index.js` da instalação carrega só o módulo da function que o Cloud Run iniciou (#140). Uma
 * function do kernel não pode carregar o `custom/` do escritório, nem o contrário: era assim que um
 * gatilho de 256 MiB carregava 222 MiB antes de receber o primeiro evento.
 */
describe('o index.js da instalação carrega o que a function precisa', () => {
  let dir = '';

  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };

  /** O que o processo carregou, dito por ele mesmo — é o que o Cloud Run carregaria. */
  const load = (target?: string): { exported: string[]; loaded: string[] } => JSON.parse(execFileSync(process.execPath, [
    '-e',
    'globalThis.loaded = []; const m = require("./index.js"); console.log(JSON.stringify({ exported: Object.keys(m).sort(), loaded: globalThis.loaded.sort() }));',
  ], { cwd: dir, env: { ...process.env, FUNCTION_TARGET: target ?? '' } }).toString());

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'microteia-index-'));
    const mark = (name: string): string => `globalThis.loaded.push('${name}');\n`;
    write('lib/handlers/audit.js', `${mark('audit')}exports.auditOne = 'a1'; exports.auditTwo = 'a2';`);
    write('lib/handlers/users.js', `${mark('users')}exports.getUser = 'u';`);
    write('lib/index.js', `${mark('kernel-index')}require('./infrastructure/firebase/initFirebase.js').initFirebase();\nObject.assign(exports, require('./handlers/audit.js'), require('./handlers/users.js'));`);
    write(INIT_FIREBASE_MODULE.replace('./', ''), `exports.initFirebase = () => { globalThis.loaded.push('init'); };`);
    write('custom/lib/index.js', `${mark('custom')}exports.officeFn = 'o';`);
    write('index.js', packageFunctionsIndexJs({
      auditOne: './lib/handlers/audit.js',
      auditTwo: './lib/handlers/audit.js',
      getUser: './lib/handlers/users.js',
    }));
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('sem FUNCTION_TARGET, carrega tudo — é o deploy descobrindo as functions', () => {
    expect(load()).toEqual({
      exported: ['auditOne', 'auditTwo', 'getUser', 'officeFn'],
      loaded: ['audit', 'custom', 'init', 'kernel-index', 'users'],
    });
  });

  it('uma function do kernel carrega só o módulo dela, sem o custom/', () => {
    expect(load('auditTwo')).toEqual({ exported: ['auditTwo'], loaded: ['audit', 'init'] });
  });

  it('uma function do escritório carrega só o custom/, sem o kernel', () => {
    expect(load('officeFn')).toEqual({ exported: ['officeFn'], loaded: ['custom', 'init'] });
  });

  it('um nome que ninguém conhece cai na carga completa, e não num módulo vazio', () => {
    expect(load('nobody').exported).toEqual(['auditOne', 'auditTwo', 'getUser', 'officeFn']);
  });
});

describe('o mapa de módulos sai do index.ts do kernel', () => {
  it('lê as duas formas de export, com um nome ou vários', () => {
    expect(exportedFunctionModules([
      "export { agentMcp } from './infrastructure/handlers/agentMcp';",
      'export {',
      '  invitePortalUser,',
      '  revokePortalUser,',
      "} from './infrastructure/handlers/portalAccess';",
    ].join('\n'))).toEqual({
      agentMcp: './lib/infrastructure/handlers/agentMcp.js',
      invitePortalUser: './lib/infrastructure/handlers/portalAccess.js',
      revokePortalUser: './lib/infrastructure/handlers/portalAccess.js',
    });
  });

  it('cobre toda function que o kernel exporta — o pack recusa o que ficar de fora', () => {
    const source = readFileSync(join(repoRoot, 'functions/src/index.ts'), 'utf8');
    const modules = exportedFunctionModules(source);
    expect(exportedFunctionNames(source).filter((name) => modules[name] === undefined)).toEqual([]);
  });
});
