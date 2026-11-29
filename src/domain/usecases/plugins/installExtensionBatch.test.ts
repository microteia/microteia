import { beforeEach, describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import type { InstalledExtension } from '../../entities/InstalledExtension';
import type { TenantExtension } from '../../entities/TenantExtension';
import type { WorkflowDefinition, WorkflowStep } from '../../entities/Workflow';
import type { ArtifactDeps } from './MarketplaceInstallUseCases';
import type { InstallExtensionDeps } from './installExtension';
import { installExtensionBatch } from './installExtensionBatch';

/**
 * O lote da #59 (fase 2): a ordem das dependências, o plano que não grava, o pacote igual que não é
 * reaplicado, e o que acontece com quem depende de um pacote recusado.
 */

let workflows: WorkflowDefinition[];
let installed: InstalledExtension[];
let writes: number;

const refuse = async (): Promise<never> => { throw new Error('não usado'); };

const artifacts = (): ArtifactDeps => ({
  screenRepository: { getAll: async () => [], upsert: refuse, delete: async () => undefined },
  workflowRepository: {
    getWorkflowDefinitions: async () => workflows,
    createWorkflowDefinition: async (tenantId, data, id) => {
      writes += 1;
      const created = { ...data, id: id ?? `wf-${workflows.length + 1}`, tenantId, createdAt: new Date(), updatedAt: new Date() } as WorkflowDefinition;
      workflows.push(created);
      return created;
    },
    updateWorkflowDefinition: async () => { writes += 1; },
    updateWorkflowSteps: async () => undefined,
    deleteWorkflowDefinition: async () => undefined,
  },
  scriptRepository: { getScripts: async () => [], createScript: refuse, updateScript: async () => undefined, deleteScript: async () => undefined },
  actionRepository: { getAll: async () => [], create: refuse, update: async () => undefined, delete: async () => undefined },
  lookupDefinitionRepository: { getAll: async () => [], upsert: refuse, delete: async () => undefined },
  tagDefinitionRepository: { getAll: async () => [], upsert: refuse, delete: async () => undefined },
  lookupRepository: { getAll: async () => [], create: refuse },
  reportRepository: { getAll: async () => [], create: refuse, update: async () => undefined, delete: async () => undefined, vouch: async () => undefined },
});

const deps = (): InstallExtensionDeps => ({
  artifacts: artifacts(),
  installed: {
    list: async () => installed,
    upsert: async (_tenantId, extension) => {
      writes += 1;
      installed = [...installed.filter((one) => one.id !== extension.id), extension];
    },
  },
  history: { record: async () => undefined },
  migrations: {
    transpile: (sourceTs) => ({ compiledJs: sourceTs }),
    run: async () => ({ outputs: { changed: 0, remaining: 0 }, logs: [], error: null }),
    repository: { get: async () => null, claim: async () => true, release: async () => undefined, recordApplied: async () => undefined, recordFailure: async () => undefined },
  },
  newRunId: () => 'run',
  now: () => new Date('2026-11-28T12:00:00Z'),
});

/** `uses`: a extensão cujo script o workflow chama — referência que só resolve com a dona instalada. */
const pkg = (id: string, options: { version?: string; dependsOn?: string[]; uses?: string; exports?: string[] } = {}): MarketplacePlugin => {
  const steps: WorkflowStep[] = options.uses
    ? [{ id: 's1', stepDefinitionId: 'run-script', type: 'Script', order: 0, enabled: true, configuration: { scriptId: { kind: 'Literal', value: `${options.uses}/shared` } } }]
    : [];
  return {
    summary: id,
    manifest: {
      id,
      version: options.version ?? '1.0.0',
      kernel: '^2.0.0',
      name: id,
      permissions: ['workflow:run'],
      ...(options.dependsOn ? { dependencies: Object.fromEntries(options.dependsOn.map((dep) => [dep, '^1.0.0'])) } : {}),
      ...(options.exports ? { exports: options.exports } : {}),
    },
    workflows: [{ templateId: `wf-${id}`, name: `W ${id}`, eventName: 'workflow.called', version: 1, condition: { kind: 'AlwaysTrue' }, steps }],
  };
};

const input = (plugin: MarketplacePlugin) => ({
  package: plugin, source: 'private' as const, version: plugin.manifest.version, authorId: 'u1', authorName: 'Ana', authorPhotoURL: null,
});

type Validate = (plugin: MarketplacePlugin) => { message: string } | null;

const run = (plugins: MarketplacePlugin[], plan = false, validate: Validate = () => null) =>
  installExtensionBatch(deps(), { tenantId: 't1', actor: { userId: 'u1', name: 'Ana' }, inputs: plugins.map(input), plan, validate });

beforeEach(() => {
  workflows = [];
  installed = [];
  writes = 0;
});

describe('installExtensionBatch (#59)', () => {
  it('a dona instala antes de quem referencia o artefato dela, qualquer que seja a ordem recebida', async () => {
    const owner = pkg('com.acme.owner', { exports: ['shared'] });
    const user = pkg('com.acme.user', { dependsOn: ['com.acme.owner'], uses: 'com.acme.owner' });

    const reports = await run([user, owner]);

    expect(reports.map((one) => [one.id, one.outcome])).toEqual([['com.acme.owner', 'installed'], ['com.acme.user', 'installed']]);
  });

  it('o plano responde o que aconteceria, sem gravar nada', async () => {
    const owner = pkg('com.acme.owner', { exports: ['shared'] });
    const user = pkg('com.acme.user', { dependsOn: ['com.acme.owner'], uses: 'com.acme.owner' });

    const reports = await run([user, owner], true);

    expect(reports.map((one) => one.outcome)).toEqual(['would-install', 'would-install']);
    expect(writes).toBe(0);
    expect(installed).toEqual([]);
  });

  it('pacote idêntico ao instalado não é reaplicado; outra versão é atualizada', async () => {
    await run([pkg('com.acme.a')]);
    writes = 0;

    const same = await run([pkg('com.acme.a')]);
    expect(same[0].outcome).toBe('unchanged');
    expect(writes).toBe(0);

    const newer = await run([pkg('com.acme.a', { version: '1.1.0' })]);
    expect(newer[0].outcome).toBe('updated');
  });

  it('quem depende de um pacote recusado no lote nem é tentado, e diz por quê', async () => {
    const invalid = (plugin: MarketplacePlugin) => (plugin.manifest.id === 'com.acme.owner' ? { message: '@core.marketplace/issue.package.no-summary' } : null);
    const owner = pkg('com.acme.owner', { exports: ['shared'] });
    const user = pkg('com.acme.user', { dependsOn: ['com.acme.owner'], uses: 'com.acme.owner' });

    const reports = await run([owner, user], false, invalid);

    expect(reports[0]).toMatchObject({ id: 'com.acme.owner', outcome: 'refused', message: '@core.marketplace/issue.package.no-summary' });
    expect(reports[1]).toMatchObject({ id: 'com.acme.user', outcome: 'skipped', messageParams: { dependency: 'com.acme.owner' } });
    expect(installed).toEqual([]);
  });

  it('a referência a uma dona que não está no escritório nem no lote é a recusa da tela', async () => {
    const reports = await run([pkg('com.acme.user', { dependsOn: ['com.acme.owner'], uses: 'com.acme.owner' })]);

    expect(reports[0]).toMatchObject({ outcome: 'refused', message: '@core.marketplace/install.dependency-missing' });
  });

  it('só DECLARAR uma dependência ausente instala, e o relatório diz que fica fora do ar até ela chegar', async () => {
    const reports = await run([pkg('com.acme.user', { dependsOn: ['com.acme.missing'] })]);

    expect(reports[0]).toMatchObject({ outcome: 'installed', pending: ['com.acme.missing'] });
  });

  it('a dependência do kernel (core.*) nunca aparece como pendente — ela está sempre presente', async () => {
    const reports = await run([pkg('com.acme.user', { dependsOn: ['core.ui', 'com.acme.missing'] })]);

    expect(reports[0]).toMatchObject({ outcome: 'installed', pending: ['com.acme.missing'] });
  });

  it('ciclo nas dependências do lote e id repetido são recusados', async () => {
    const reports = await run([
      pkg('com.acme.x', { dependsOn: ['com.acme.y'] }),
      pkg('com.acme.y', { dependsOn: ['com.acme.x'] }),
      pkg('com.acme.z'),
      pkg('com.acme.z', { version: '2.0.0' }),
    ]);

    expect(reports.map((one) => [one.id, one.outcome, one.message ?? ''])).toEqual([
      ['com.acme.z', 'installed', ''],
      ['com.acme.x', 'refused', '@core.marketplace/install.batch.cycle'],
      ['com.acme.y', 'refused', '@core.marketplace/install.batch.cycle'],
      ['com.acme.z', 'refused', '@core.marketplace/install.batch.duplicate'],
    ]);
  });
});

describe('installExtensionBatch — a importação como a tela (#59)', () => {
  const sources = new Map<string, TenantExtension>();
  const privateSources = {
    get: async (_tenantId: string, id: string) => sources.get(id) ?? null,
    upsert: async (_tenantId: string, extension: TenantExtension) => { sources.set(extension.id, extension); },
  };
  const runWithSources = (plugins: MarketplacePlugin[]) => installExtensionBatch(deps(), {
    tenantId: 't1', actor: { userId: 'u1', name: 'Ana' }, inputs: plugins.map(input), plan: false, validate: () => null, privateSources,
  });

  beforeEach(() => sources.clear());

  it('o pacote instalado fica também entre as extensões do escritório, importado e desligado', async () => {
    await runWithSources([pkg('com.acme.a')]);

    expect(sources.get('com.acme.a')).toMatchObject({ origin: 'imported', active: false, createdBy: 'u1', createdByName: 'Ana' });
  });

  it('o id de uma extensão MONTADA no escritório é a recusa da tela, e nada é instalado', async () => {
    sources.set('com.acme.a', {
      id: 'com.acme.a', tenantId: 't1', active: true, package: pkg('com.acme.a'), origin: 'authored',
      createdBy: 'u9', createdAt: new Date(), updatedAt: new Date(),
    });

    const reports = await runWithSources([pkg('com.acme.a', { version: '2.0.0' })]);

    expect(reports[0]).toMatchObject({ outcome: 'refused', message: '@core.marketplace/import.authored-here' });
    expect(installed).toEqual([]);
    expect(sources.get('com.acme.a')?.origin).toBe('authored');
  });
});
