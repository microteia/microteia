// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/installExtensionBatch.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { InstalledExtension } from '../../entities/InstalledExtension';
import type { TenantExtension } from '../../entities/TenantExtension';
import { importRefusal } from './extensionOrigin';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import { LocalizedError } from '../../errors/LocalizedError';
import type { InstallBatchOutcome } from '../../schema/plugin/installBatch';
import type { LocalizedIssue } from './pluginReferences';
import { DependencyRangeRefusal } from './crossExtensionRefs';
import { packageRevision } from './extensionHistory';
import {
  checkInstall,
  installExtension,
  type InstallActor,
  type InstallExtensionDeps,
  type InstallExtensionInput,
  type InstallOptions,
} from './installExtension';

/**
 * Vários pacotes de uma vez, pela porta única (#59, fase 2) — o que um CI precisa depois de um
 * `microteia-plugin build --all`.
 *
 * Cada pacote passa por `installExtension`, com as mesmas recusas da tela. O que o lote acrescenta é a
 * ORDEM: quem referencia artefato de outra extensão só instala depois da dona (análise da #60), e por isso
 * o lote segue as dependências declaradas, não a ordem em que os pacotes chegaram. Um pacote cuja
 * dependência do lote foi recusada nem é tentado — a recusa dele seria a consequência, não a causa.
 */

export interface InstallBatchReport {
  id: string;
  version: string;
  outcome: InstallBatchOutcome;
  /**
   * Dependências declaradas que, depois do lote, não estão instaladas ou estão desligadas: a extensão
   * fica instalada e FORA DO AR até elas chegarem, e então sobe sozinha.
   */
  pending: string[];
  /** A recusa (ou o motivo de não ter sido tentado), como REFERÊNCIA de mensagem. */
  message?: string;
  messageParams?: Record<string, string>;
  /** As extensões que a troca deixaria fora da faixa — a recusa que aceita `acceptDependencyRanges`. */
  issues?: readonly LocalizedIssue[];
}

/**
 * A fonte PRIVADA do escritório (`tenants/{id}/extensions`) — o que a tela grava quando importa um
 * `.json`, antes de instalá-lo. O lote faz os dois passos, para que o resultado seja o da tela: a extensão
 * aparece entre as do escritório, com origem `imported`, e a próxima versão a atualiza.
 */
export interface PrivateSourcePort {
  get(tenantId: string, id: string): Promise<TenantExtension | null>;
  upsert(tenantId: string, extension: TenantExtension): Promise<void>;
}

export interface InstallBatchRequest {
  tenantId: string;
  actor: InstallActor;
  inputs: readonly InstallExtensionInput[];
  /** Responde o que aconteceria, sem gravar nada. */
  plan: boolean;
  options?: InstallOptions;
  /** Ausente, o lote só instala; presente, importa como a tela antes. */
  privateSources?: PrivateSourcePort;
  /** A validação do pacote, que mora na infraestrutura (o domínio não importa o SDK). */
  validate: (pkg: MarketplacePlugin) => { message: string; messageParams?: Record<string, string> } | null;
}

const declaredDependencies = (pkg: MarketplacePlugin): string[] => Object.keys(pkg.manifest.dependencies ?? {});

const refusalOf = (error: unknown): Pick<InstallBatchReport, 'message' | 'messageParams' | 'issues'> | null => {
  if (error instanceof DependencyRangeRefusal) return { message: error.message, messageParams: error.messageParams, issues: error.issues };
  if (error instanceof LocalizedError) return { message: error.message, ...(error.messageParams ? { messageParams: error.messageParams } : {}) };
  return null;
};

/**
 * A ordem das dependências DENTRO do lote; o que fica de fora é ciclo. Entre pacotes sem relação vale a
 * ordem em que chegaram, para que o relatório seja previsível.
 */
const dependencyOrder = (inputs: readonly InstallExtensionInput[]): { order: InstallExtensionInput[]; cyclic: InstallExtensionInput[] } => {
  const byId = new Map(inputs.map((input) => [input.package.manifest.id, input]));
  const done = new Set<string>();
  const order: InstallExtensionInput[] = [];
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const input of inputs) {
      const id = input.package.manifest.id;
      if (done.has(id)) continue;
      const waiting = declaredDependencies(input.package).some((dep) => byId.has(dep) && !done.has(dep));
      if (waiting) continue;
      done.add(id);
      order.push(input);
      progressed = true;
    }
  }
  return { order, cyclic: inputs.filter((input) => !done.has(input.package.manifest.id)) };
};

/** O registro que o PLANO supõe — só o que as recusas dos pacotes seguintes leem. */
const plannedRecord = (tenantId: string, input: InstallExtensionInput, existing: InstalledExtension | undefined): InstalledExtension => ({
  id: input.package.manifest.id,
  tenantId,
  active: existing?.active ?? true,
  package: input.package,
  source: input.source,
  installedVersion: input.version,
  authorId: input.authorId,
  authorName: input.authorName,
  authorPhotoURL: input.authorPhotoURL,
  installedBy: existing?.installedBy ?? '',
  codeTrust: existing?.codeTrust ?? null,
  backendState: existing?.backendState ?? null,
  backendPending: existing?.backendPending ?? null,
  seededLookupOptions: existing?.seededLookupOptions ?? null,
  installedAt: existing?.installedAt ?? new Date(0),
  updatedAt: new Date(0),
});

const pendingOf = (pkg: MarketplacePlugin, installed: readonly InstalledExtension[]): string[] =>
  declaredDependencies(pkg).filter((dep) => {
    const found = installed.find((extension) => extension.id === dep);
    return !found || !found.active;
  });

/** A importação como a tela a grava: a fonte nasce desligada, e quem a trouxe primeiro continua o criador. */
const recordPrivateSource = async (
  request: InstallBatchRequest,
  input: InstallExtensionInput,
  existing: TenantExtension | null,
): Promise<void> => {
  if (!request.privateSources) return;
  const now = new Date();
  await request.privateSources.upsert(request.tenantId, {
    id: input.package.manifest.id,
    tenantId: request.tenantId,
    active: existing?.active ?? false,
    package: input.package,
    origin: 'imported',
    createdBy: existing?.createdBy ?? request.actor.userId,
    createdByName: existing?.createdByName ?? request.actor.name,
    createdByPhotoURL: existing?.createdByPhotoURL ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
};

export const installExtensionBatch = async (
  deps: InstallExtensionDeps,
  request: InstallBatchRequest,
): Promise<InstallBatchReport[]> => {
  const { tenantId, actor, plan, options } = request;
  const reports = new Map<string, InstallBatchReport>();
  const report = (input: InstallExtensionInput, entry: Omit<InstallBatchReport, 'id' | 'version' | 'pending'>): void => {
    reports.set(input.package.manifest.id, { id: input.package.manifest.id, version: input.version, pending: [], ...entry });
  };

  // O mesmo id duas vezes é ambíguo — qual das duas o autor queria? Vale a primeira, e a segunda é recusada.
  const unique: InstallExtensionInput[] = [];
  const duplicates: InstallExtensionInput[] = [];
  for (const input of request.inputs) {
    (unique.some((one) => one.package.manifest.id === input.package.manifest.id) ? duplicates : unique).push(input);
  }

  const { order, cyclic } = dependencyOrder(unique);
  let installed = await deps.installed.list(tenantId);
  let stopped = false;

  for (const input of order) {
    const id = input.package.manifest.id;
    if (stopped) {
      report(input, { outcome: 'skipped', message: '@core.marketplace/install.batch.stopped' });
      continue;
    }
    const invalid = request.validate(input.package);
    if (invalid) {
      report(input, { outcome: 'refused', ...invalid });
      continue;
    }
    const failedDependency = declaredDependencies(input.package)
      .find((dep) => ['refused', 'skipped'].includes(reports.get(dep)?.outcome ?? ''));
    if (failedDependency) {
      report(input, { outcome: 'skipped', message: '@core.marketplace/install.batch.dependency-refused', messageParams: { dependency: failedDependency } });
      continue;
    }

    /**
     * Importar por cima de uma extensão MONTADA no escritório é a recusa da tela: trocaria uma fonte que
     * ele edita por uma cópia fechada.
     */
    const privateSource = await request.privateSources?.get(tenantId, id) ?? null;
    const imported = importRefusal(privateSource ?? undefined);
    if (imported) {
      report(input, { outcome: 'refused', message: imported.message, ...(imported.messageParams ? { messageParams: imported.messageParams } : {}) });
      continue;
    }

    const existing = installed.find((extension) => extension.id === id);
    if (existing && existing.installedVersion === input.version
      && await packageRevision(existing.package) === await packageRevision(input.package)) {
      if (!plan && !privateSource) await recordPrivateSource(request, input, null);
      report(input, { outcome: 'unchanged' });
      continue;
    }

    try {
      if (plan) {
        await checkInstall(deps, tenantId, input, installed, options);
        installed = [...installed.filter((extension) => extension.id !== id), plannedRecord(tenantId, input, existing)];
        report(input, { outcome: existing ? 'would-update' : 'would-install' });
      } else {
        await installExtension(deps, { tenantId, actor, input, options });
        await recordPrivateSource(request, input, privateSource);
        installed = await deps.installed.list(tenantId);
        report(input, { outcome: existing ? 'updated' : 'installed' });
      }
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal) {
        report(input, { outcome: 'refused', ...refusal });
        continue;
      }
      // Uma falha que não é recusa deixa o escritório num estado que este lote não conhece: os pacotes
      // seguintes não são tentados, e o relatório diz quais ficaram de fora.
      console.error(`[installExtensionBatch] ${tenantId}/${id}:`, error);
      report(input, { outcome: 'refused', message: '@core.marketplace/install.failed' });
      stopped = true;
    }
  }

  for (const input of cyclic) report(input, { outcome: 'refused', message: '@core.marketplace/install.batch.cycle', messageParams: { id: input.package.manifest.id } });

  // O que está (ou estaria) instalado responde o que fica fora do ar; recusado e não tentado não ficam.
  const ordered = [...order, ...cyclic].map((input) => {
    const entry = reports.get(input.package.manifest.id) as InstallBatchReport;
    return entry.outcome === 'refused' || entry.outcome === 'skipped'
      ? entry
      : { ...entry, pending: pendingOf(input.package, installed) };
  });
  return [
    ...ordered,
    ...duplicates.map((input): InstallBatchReport => ({
      id: input.package.manifest.id,
      version: input.version,
      outcome: 'refused',
      pending: [],
      message: '@core.marketplace/install.batch.duplicate',
      messageParams: { id: input.package.manifest.id },
    })),
  ];
};
