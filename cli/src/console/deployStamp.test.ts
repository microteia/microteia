import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../shared/paths.js';
import { deployedAfter } from './environment.js';

/**
 * #99: o `deploy` gravava `deployed: 9.306.0` antes de olhar as falhas, com seis gatilhos fora do ar.
 * O aviso de falha se perdeu com o terminal, e o carimbo, que era o único registro, dizia o contrário.
 */
describe('o carimbo do kernel publicado', () => {
  it('avança quando as functions subiram sem falha', () => {
    expect(deployedAfter('9.305.2', '9.306.0', { functions: true, failed: false })).toBe('9.306.0');
  });

  it('fica no anterior quando algo falhou', () => {
    expect(deployedAfter('9.305.2', '9.306.0', { functions: true, failed: true })).toBe('9.305.2');
  });

  it('fica no anterior quando o passo de functions não rodou (--only hosting)', () => {
    expect(deployedAfter('9.305.2', '9.306.0', { functions: false, failed: false })).toBe('9.305.2');
  });

  it('a primeira instalação que falha continua sem carimbo, e a seguinte repete o --force', () => {
    expect(deployedAfter(null, '9.306.0', { functions: true, failed: true })).toBeNull();
  });

  /**
   * A ordem só aparece contra um projeto Firebase de verdade, e por isso o teste lê a fonte: o número
   * novo é escrito DEPOIS da recusa por falha, e o provisionamento (que regrava o arquivo) recebe o
   * anterior.
   */
  it('o deploy só escreve o número novo depois de conferir as falhas', () => {
    const deploy = readFileSync(join(repoRoot, 'cli/src/console/deploy.ts'), 'utf8');
    const refused = deploy.indexOf("throw new Error('Some components did not deploy.')");
    const stamped = deploy.indexOf('kernel: { ...current.kernel, deployed }');

    expect(refused).toBeGreaterThan(-1);
    expect(stamped).toBeGreaterThan(refused);
    expect(deploy).toContain('kernel: { version: manifest.version, deployed: environment.kernel.deployed }');
    expect(deploy).not.toContain('deployed: manifest.version }');
  });
});
