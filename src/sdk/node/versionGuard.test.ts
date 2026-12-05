import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { KERNEL_VERSION } from '../../domain/schema/plugin/kernelVersion';
import { buildPlugin } from './compile';
import { INSTALLED_CATALOG_FILE, INSTALLED_CATALOG_VERSION } from './installedCatalog';
import { MCP_INSTRUCTIONS, runMcpTool } from './mcp';
import { topChangelogVersion, versionReport } from './versionGuard';

/**
 * A regra "toda mudança sobe a versão" estava escrita em três documentos e não era cobrada em lugar
 * nenhum, e o `build_plugin` do MCP não gravava o `dist/`. O resultado, visto nos escritórios: pacote
 * alterado sob o número antigo, e `dist/` com o build da semana anterior (#115).
 */

const source = (version: string, summary: string): string => `export default {
  manifest: {
    id: 'com.example.billing',
    version: '${version}',
    kernel: '^2.0.0',
    name: 'Billing',
    description: 'Invoices.',
    contributes: [],
  },
  summary: '${summary}',
  workflows: [],
};
`;

const changelog = (version: string): string => `# Release notes — Billing

<!-- A new entry goes here, above the previous ones:

#### [9.9.9] — YYYY-MM-DD

- What a person will notice, in one plain sentence.
-->

#### [${version}] — 2026-12-04

- Something.
`;

const workspace = mkdtempSync(join(tmpdir(), 'microteia-version-guard-'));
const folder = join(workspace, 'billing');
const entry = join(folder, 'plugin.ts');
const dist = join(workspace, 'dist');
const built = join(dist, 'com.example.billing.json');

const write = (version: string, summary: string, notes: string = version): void => {
  writeFileSync(entry, source(version, summary));
  writeFileSync(join(folder, 'VERSIONS.md'), changelog(notes));
};

const report = () => versionReport(buildPlugin({ entry }).package, entry, dist, workspace);

beforeEach(() => {
  rmSync(workspace, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(workspace, 'package.json'), '{}');
});

afterAll(() => rmSync(workspace, { recursive: true, force: true }));

describe('a versão conferida contra o que já saiu daqui', () => {
  it('o primeiro build não tem com o que comparar e não acusa nada', () => {
    write('1.0.0', 'First.');
    expect(report()).toEqual([]);
  });

  it('acusa o pacote que mudou e manteve a versão do dist/ — e isso recusa o build', () => {
    write('1.0.0', 'First.');
    runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    write('1.0.0', 'Changed.');
    const findings = report();
    expect(findings.map((one) => [one.status, one.refuses])).toEqual([['not-raised', true]]);
    expect(findings[0].detail).toContain('dist/com.example.billing.json');
  });

  it('subir só a versão não é mudança de conteúdo, e o rebuild idêntico também não acusa', () => {
    write('1.0.0', 'First.');
    runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    expect(report()).toEqual([]);
    write('1.0.1', 'Changed.');
    expect(report()).toEqual([]);
  });

  it('acusa a versão abaixo da que já foi compilada', () => {
    write('1.2.0', 'First.');
    runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    write('1.1.0', 'First.');
    expect(report().map((one) => [one.status, one.refuses])).toEqual([['below-built', true]]);
  });

  it('avisa, sem recusar, quando o topo do VERSIONS.md não é a versão do manifest', () => {
    write('1.1.0', 'First.', '1.0.0');
    expect(report().map((one) => [one.status, one.refuses])).toEqual([['changelog-behind', false]]);
  });

  it('avisa quando a versão é menor que a que o escritório do retrato roda', () => {
    write('1.0.0', 'First.');
    writeFileSync(join(workspace, INSTALLED_CATALOG_FILE), JSON.stringify({
      version: INSTALLED_CATALOG_VERSION,
      projectId: 'office-prod',
      tenantId: 'tenant-1',
      tenantName: 'Head office',
      exportedAt: new Date().toISOString(),
      kernelVersion: KERNEL_VERSION,
      consoleVersion: '2.49.0',
      extensions: [{ id: 'com.example.billing', name: 'Billing', version: '1.3.0', active: true }],
      screens: [],
      lookups: [],
      tagLists: [],
    }));
    const findings = report();
    expect(findings.map((one) => [one.status, one.refuses])).toEqual([['below-installed', false]]);
    expect(findings[0].detail).toContain('Head office runs 1.3.0');
  });
});

describe('o topo do VERSIONS.md', () => {
  it('ignora o exemplo comentado que o create semeia acima da primeira entrada', () => {
    expect(topChangelogVersion(changelog('1.0.0'))).toBe('1.0.0');
  });

  it('não acha versão num arquivo sem entrada', () => {
    expect(topChangelogVersion('# Release notes\n\nNothing yet.\n')).toBeNull();
  });
});

describe('build_plugin grava o dist/ e cobra a versão', () => {
  it('grava o mesmo .json que o build da CLI gravaria', () => {
    write('1.0.0', 'First.');
    const answer = runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    expect(answer).toContain('Written: dist/com.example.billing.json');
    expect(readFileSync(built, 'utf8')).toBe(buildPlugin({ entry }).json);
  });

  it('write: false só mostra o JSON e não grava nada', () => {
    write('1.0.0', 'First.');
    const answer = runMcpTool('build_plugin', { path: 'billing/plugin.ts', write: false }, workspace);
    expect(answer).toContain('"com.example.billing"');
    expect(existsSync(built)).toBe(false);
  });

  it('recusa sobrescrever com o pacote alterado na mesma versão, e o dist/ fica como estava', () => {
    write('1.0.0', 'First.');
    runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    const before = readFileSync(built, 'utf8');
    write('1.0.0', 'Changed.');
    const answer = runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    expect(answer).toContain('Nothing written');
    expect(answer).toContain('not-raised');
    expect(readFileSync(built, 'utf8')).toBe(before);
  });

  it('sameVersion grava mesmo assim, e diz que manteve a versão', () => {
    write('1.0.0', 'First.');
    runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    write('1.0.0', 'Changed.');
    const answer = runMcpTool('build_plugin', { path: 'billing/plugin.ts', sameVersion: true }, workspace);
    expect(answer).toContain('Kept v1.0.0');
    expect(readFileSync(built, 'utf8')).toContain('Changed.');
  });

  it('validate_plugin avisa antes que o build vai recusar', () => {
    write('1.0.0', 'First.');
    runMcpTool('build_plugin', { path: 'billing/plugin.ts' }, workspace);
    write('1.0.0', 'Changed.');
    expect(runMcpTool('validate_plugin', { path: 'billing/plugin.ts' }, workspace))
      .toContain('not-raised, build_plugin refuses');
  });
});

describe('as instruções do servidor MCP', () => {
  /**
   * É o único texto que chega ao agente sem ele abrir arquivo. Sem as três etapas aqui, a regra volta
   * a depender de alguém ler o AGENTS.md.
   */
  it('dizem quando uma mudança está pronta: versão, VERSIONS.md, validate_plugin e build_plugin', () => {
    for (const word of ['manifest.version', 'VERSIONS.md', 'validate_plugin', 'build_plugin', 'dist/<id>.json']) {
      expect(MCP_INSTRUCTIONS).toContain(word);
    }
  });
});
