import { beforeEach, describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import type { InstalledExtension } from '../../entities/InstalledExtension';
import type { WorkflowDefinition, WorkflowStep } from '../../entities/Workflow';
import type { LocalizedMessage } from '../../schema/i18n/localizedMessage';
import type { ArtifactDeps } from './MarketplaceInstallUseCases';
import type { InstallExtensionDeps } from './installExtension';
import { installNextDefaultExtension, type DefaultCatalogPackage, type DefaultExtensionsInstallDeps } from './installDefaultExtension';

/**
 * As extensões padrão instaladas pelo servidor (#59, fase 3): de onde cada uma vem, a dependência
 * embutida que entra antes, e o que acontece com a que não pode entrar — ela sai da lista com o motivo,
 * porque não há ninguém para responder "tentar de novo".
 */

let workflows: WorkflowDefinition[];
let installed: InstalledExtension[];
let pending: string[];
let settled: { id: string; failure: LocalizedMessage | null }[];
let catalog: Record<string, DefaultCatalogPackage>;
let builtins: Record<string, MarketplacePlugin>;
let errors: string[];
let explode: boolean;

const refuse = async (): Promise<never> => { throw new Error('não usado'); };

const artifacts = (): ArtifactDeps => ({
  screenRepository: { getAll: async () => [], upsert: refuse, delete: async () => undefined },
  workflowRepository: {
    getWorkflowDefinitions: async () => workflows,
    createWorkflowDefinition: async (tenantId, data, id) => {
      if (explode) throw new Error('Firestore fora do ar');
      const created = { ...data, id: id ?? `wf-${workflows.length + 1}`, tenantId, createdAt: new Date(), updatedAt: new Date() } as WorkflowDefinition;
      workflows.push(created);
      return created;
    },
    updateWorkflowDefinition: async () => undefined,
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

const install = (): InstallExtensionDeps => ({
  artifacts: artifacts(),
  installed: {
    list: async () => installed,
    upsert: async (_tenantId, extension) => {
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

const deps = (): DefaultExtensionsInstallDeps => ({
  install: install(),
  onboarding: {
    claim: async () => pending[0] ?? null,
    settle: async (_tenantId, id, _holder, failure) => {
      pending = pending.filter((one) => one !== id);
      settled.push({ id, failure });
    },
  },
  catalogPackage: async (id) => catalog[id] ?? null,
  builtinPackage: (id) => builtins[id] ?? null,
  owner: async () => ({ userId: 'dona', name: 'Dona' }),
  logger: { error: (message) => errors.push(message) },
});

const pkg = (id: string, options: { dependsOn?: string[]; uses?: string } = {}): MarketplacePlugin => {
  const steps: WorkflowStep[] = options.uses
    ? [{ id: 's1', stepDefinitionId: 'run-script', type: 'Script', order: 0, enabled: true, configuration: { scriptId: { kind: 'Literal', value: `${options.uses}/shared` } } }]
    : [];
  return {
    summary: id,
    manifest: {
      id,
      version: '1.0.0',
      kernel: '^2.0.0',
      name: id,
      permissions: ['workflow:run'],
      ...(options.dependsOn ? { dependencies: Object.fromEntries(options.dependsOn.map((dep) => [dep, '^1.0.0'])) } : {}),
    },
    workflows: [{ templateId: `wf-${id}`, name: `W ${id}`, eventName: 'workflow.called', version: 1, condition: { kind: 'AlwaysTrue' }, steps }],
  };
};

const published = (plugin: MarketplacePlugin): DefaultCatalogPackage => ({
  package: plugin, version: plugin.manifest.version, publishedBy: 'autora', ownerName: 'Autora', ownerPhotoURL: null,
});

const step = () => installNextDefaultExtension(deps(), 't1', 'evento-1');
const sourceOf = (id: string) => installed.find((one) => one.id === id)?.source;

beforeEach(() => {
  workflows = [];
  installed = [];
  pending = [];
  settled = [];
  catalog = {};
  builtins = {};
  errors = [];
  explode = false;
});

describe('installNextDefaultExtension — as padrão do escritório novo, pelo servidor', () => {
  it('sem trava obtida (lista vazia ou outro passo instalando), não faz nada', async () => {
    expect(await step()).toBe('idle');
    expect(settled).toEqual([]);
  });

  it('a do catálogo entra como pública, em nome do dono, e sai da lista', async () => {
    catalog = { 'com.acme.crm': published(pkg('com.acme.crm')) };
    pending = ['com.acme.crm'];
    expect(await step()).toBe('installed');
    expect(sourceOf('com.acme.crm')).toBe('public');
    expect(installed[0]).toMatchObject({ installedBy: 'dona', authorId: 'autora' });
    expect(settled).toEqual([{ id: 'com.acme.crm', failure: null }]);
  });

  it('a que não está no catálogo vem do bundle, como embutida', async () => {
    builtins = { 'com.microteia.locale-pt-br': pkg('com.microteia.locale-pt-br') };
    pending = ['com.microteia.locale-pt-br'];
    await step();
    expect(sourceOf('com.microteia.locale-pt-br')).toBe('builtin');
  });

  it('a dependência embutida, que não está na lista, entra antes de quem depende dela', async () => {
    builtins = { 'com.microteia.brasil': pkg('com.microteia.brasil') };
    catalog = { 'com.acme.law': published(pkg('com.acme.law', { dependsOn: ['com.microteia.brasil'] })) };
    pending = ['com.acme.law'];
    await step();
    expect(installed.map((one) => `${one.source}:${one.id}`)).toEqual(['builtin:com.microteia.brasil', 'public:com.acme.law']);
  });

  it('a que não existe mais em lugar nenhum sai da lista com o motivo', async () => {
    pending = ['com.acme.gone'];
    expect(await step()).toBe('failed');
    expect(settled).toEqual([{ id: 'com.acme.gone', failure: { message: '@core.marketplace/onboarding.unavailable' } }]);
  });

  it('a que já está instalada — um passo que caiu antes de tirá-la da lista — só sai', async () => {
    catalog = { 'com.acme.crm': published(pkg('com.acme.crm')) };
    pending = ['com.acme.crm'];
    await step();
    pending = ['com.acme.crm'];
    settled = [];
    workflows = [];
    expect(await step()).toBe('installed');
    expect(workflows).toEqual([]);
  });

  it('a recusa da instalação vira o motivo, e a lista segue', async () => {
    catalog = { 'com.acme.sales': published(pkg('com.acme.sales', { uses: 'com.acme.lib' })) };
    pending = ['com.acme.sales', 'com.acme.other'];
    expect(await step()).toBe('failed');
    expect(settled[0].id).toBe('com.acme.sales');
    expect(settled[0].failure?.message).toMatch(/^@core\./);
    expect(pending).toEqual(['com.acme.other']);
  });

  it('a falha inesperada também sai com motivo genérico, e vai para o log', async () => {
    catalog = { 'com.acme.crm': published(pkg('com.acme.crm')) };
    pending = ['com.acme.crm'];
    explode = true;
    expect(await step()).toBe('failed');
    expect(settled).toEqual([{ id: 'com.acme.crm', failure: { message: '@core.marketplace/install.failed' } }]);
    expect(errors[0]).toContain('Firestore fora do ar');
  });
});
