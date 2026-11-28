import { beforeEach, describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import type { InstalledExtension } from '../../entities/InstalledExtension';
import type { ExtensionHistoryEntry } from '../../entities/ExtensionHistory';
import type { AppliedMigration, ExtensionMigrationState } from '../../entities/ExtensionMigration';
import type { WorkflowDefinition } from '../../entities/Workflow';
import type { ArtifactDeps } from './MarketplaceInstallUseCases';
import { DependencyRangeRefusal } from './crossExtensionRefs';
import { LocalizedError } from '../../errors/LocalizedError';
import { installExtension, type InstallExtensionDeps } from './installExtension';

/**
 * A porta única da instalação (#59). A convergência dos artefatos tem os próprios testes; aqui se prova
 * a ORQUESTRAÇÃO que saiu do store do front: as recusas antes de qualquer gravação, o que o registro
 * preserva, o consentimento de faixa e a ordem das migrações em volta da convergência.
 */

const events: string[] = [];
let workflows: WorkflowDefinition[];
let installed: InstalledExtension[];
let history: ExtensionHistoryEntry[];
let migrationState: ExtensionMigrationState | null;

const refuse = async (): Promise<never> => {
  throw new Error('nenhum pacote destes testes traz este artefato');
};

const artifacts = (): ArtifactDeps => ({
  screenRepository: { getAll: async () => [], upsert: refuse, delete: async () => undefined },
  workflowRepository: {
    getWorkflowDefinitions: async () => workflows,
    createWorkflowDefinition: async (tenantId, data, id) => {
      events.push('artifacts');
      const created = { ...data, id: id ?? `wf-${workflows.length + 1}`, tenantId, createdAt: new Date(), updatedAt: new Date() } as WorkflowDefinition;
      workflows.push(created);
      return created;
    },
    updateWorkflowDefinition: async () => { events.push('artifacts'); },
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
      events.push('record');
      installed = [...installed.filter((one) => one.id !== extension.id), extension];
    },
  },
  history: { record: async (_tenantId, _pluginId, entry) => { events.push('history'); history.push(entry); } },
  migrations: {
    transpile: (sourceTs) => ({ compiledJs: sourceTs }),
    run: async (compiledJs) => {
      events.push(`run:${compiledJs}`);
      return { outputs: { changed: 0, remaining: 0 }, logs: [], error: null };
    },
    repository: {
      get: async () => migrationState,
      claim: async () => { events.push('claim'); return true; },
      release: async () => { events.push('release'); },
      recordApplied: async (_tenantId, pluginId, applied: AppliedMigration[]) => {
        migrationState = { pluginId, tenantId: 't1', applied: [...(migrationState?.applied ?? []), ...applied], lastError: null, lock: null };
      },
      recordFailure: async () => undefined,
    },
  },
  newRunId: () => 'run-1',
  now: () => new Date('2026-11-28T12:00:00Z'),
});

const packageOf = (version: string, extra: Partial<MarketplacePlugin> = {}): MarketplacePlugin => ({
  summary: 'A',
  manifest: { id: 'com.acme.a', version, kernel: '^2.0.0', name: 'A', permissions: ['workflow:run'] },
  workflows: [{ templateId: 'wf', name: 'W', eventName: 'workflow.called', version: 1, condition: { kind: 'AlwaysTrue' }, steps: [] }],
  ...extra,
});

const input = (pkg: MarketplacePlugin) => ({
  package: pkg, source: 'private' as const, version: pkg.manifest.version, authorId: 'author', authorName: 'Author', authorPhotoURL: null,
});

const actor = { userId: 'u1', name: 'Ana' };

const installedCopy = (pkg: MarketplacePlugin, extra: Partial<InstalledExtension> = {}): InstalledExtension => ({
  id: pkg.manifest.id, tenantId: 't1', active: true, package: pkg, source: 'private', installedVersion: pkg.manifest.version,
  authorId: 'author', authorName: 'Author', authorPhotoURL: null, installedBy: 'u0', codeTrust: null, backendState: null,
  backendPending: null, seededLookupOptions: null, installedAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...extra,
});

beforeEach(() => {
  events.length = 0;
  workflows = [];
  installed = [];
  history = [];
  migrationState = null;
});

describe('installExtension — a porta única (#59)', () => {
  it('instalação nova: converge, registra o histórico com quem aplicou e só então grava o registro', async () => {
    const record = await installExtension(deps(), { tenantId: 't1', actor, input: input(packageOf('1.0.0')) });

    expect(events).toEqual(['artifacts', 'history', 'record']);
    expect(workflows.map((one) => one.name)).toEqual(['W']);
    expect(history[0]).toMatchObject({ version: '1.0.0', appliedBy: 'u1', appliedByName: 'Ana' });
    expect(record).toMatchObject({ id: 'com.acme.a', active: true, installedBy: 'u1', installedVersion: '1.0.0' });
    expect(installed).toHaveLength(1);
  });

  it('atualização preserva o que é do escritório: ligado/desligado, confiança de código e quem instalou', async () => {
    const trust = { hash: 'h', trustedBy: 'u9', trustedByName: 'Bia', trustedAt: new Date('2026-02-01T00:00:00Z') };
    installed = [installedCopy(packageOf('1.0.0'), { active: false, codeTrust: trust })];

    const record = await installExtension(deps(), { tenantId: 't1', actor, input: input(packageOf('1.1.0')) });

    expect(record).toMatchObject({ active: false, codeTrust: trust, installedBy: 'u0', installedVersion: '1.1.0' });
    expect(record.installedAt).toEqual(new Date('2026-01-01T00:00:00Z'));
  });

  it('a referência a artefato de extensão ausente é recusada ANTES de qualquer gravação', async () => {
    const pkg = packageOf('1.0.0', {
      manifest: { id: 'com.acme.a', version: '1.0.0', kernel: '^2.0.0', name: 'A', permissions: ['workflow:run'], dependencies: { 'com.acme.b': '^1.0.0' } },
      workflows: [{
        templateId: 'wf', name: 'W', eventName: 'workflow.called', version: 1, condition: { kind: 'AlwaysTrue' },
        steps: [{ id: 's1', stepDefinitionId: 'run-script', type: 'Script', order: 0, enabled: true, configuration: { scriptId: { kind: 'Literal', value: 'com.acme.b/script-1' } } }],
      }],
    });

    await expect(installExtension(deps(), { tenantId: 't1', actor, input: input(pkg) })).rejects.toBeInstanceOf(LocalizedError);
    expect(events).toEqual([]);
  });

  it('a faixa que deixaria uma dependente fora do ar pede consentimento; com ele, instala', async () => {
    const dependent: MarketplacePlugin = {
      summary: 'B',
      manifest: { id: 'com.acme.b', version: '1.0.0', kernel: '^2.0.0', name: 'B', dependencies: { 'com.acme.a': '^1.0.0' } },
      workflows: [],
    };
    installed = [installedCopy(packageOf('1.0.0')), installedCopy(dependent)];

    await expect(installExtension(deps(), { tenantId: 't1', actor, input: input(packageOf('2.0.0')) }))
      .rejects.toBeInstanceOf(DependencyRangeRefusal);
    expect(events).toEqual([]);

    await installExtension(deps(), { tenantId: 't1', actor, input: input(packageOf('2.0.0')), options: { acceptDependencyRanges: true } });
    expect(installed.find((one) => one.id === 'com.acme.a')?.installedVersion).toBe('2.0.0');
  });

  it('migrações de uma atualização: trava, `before`, a convergência, `after`, e solta a trava', async () => {
    installed = [installedCopy(packageOf('1.0.0'))];
    const pkg = packageOf('1.1.0', {
      migrations: [
        { id: 'm-before', version: '1.1.0', name: 'antes', sourceTs: 'BEFORE', phase: 'before' },
        { id: 'm-after', version: '1.1.0', name: 'depois', sourceTs: 'AFTER' },
      ],
    });

    await installExtension(deps(), { tenantId: 't1', actor, input: input(pkg) });

    expect(events).toEqual(['claim', 'run:BEFORE', 'artifacts', 'history', 'record', 'run:AFTER', 'release']);
    expect(migrationState?.applied.map((one) => one.id)).toEqual(['m-before', 'm-after']);
  });

  it('instalação nova só CARIMBA a migração que não roda na instalação — não há dado antigo a consertar', async () => {
    const pkg = packageOf('1.0.0', { migrations: [{ id: 'm1', version: '1.0.0', name: 'm', sourceTs: 'M1' }] });

    await installExtension(deps(), { tenantId: 't1', actor, input: input(pkg) });

    expect(events.filter((event) => event.startsWith('run:'))).toEqual([]);
    expect(migrationState?.applied.map((one) => one.id)).toEqual(['m1']);
  });
});
