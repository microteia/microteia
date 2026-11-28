// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/data/mappers/extensionMappers.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type {
  ExtensionBackendPending,
  ExtensionBackendState,
  ExtensionCodeTrust,
  InstalledExtension,
  InstalledExtensionSource,
} from '../../domain/entities/InstalledExtension';
import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import type { TenantExtension } from '../../domain/entities/TenantExtension';
import { isTenantExtensionOrigin, legacyOriginOf } from '../../domain/usecases/plugins/extensionOrigin';
import type { ExtensionHistory, ExtensionHistoryEntry, ExtensionHistoryVersion } from '../../domain/entities/ExtensionHistory';
import type { AppliedMigration, ExtensionMigrationState, MigrationFailure, MigrationLock } from '../../domain/entities/ExtensionMigration';
import type { SeededLookupOptions } from '../../domain/schema/lookupSeed';
import { isBackendPendingReason } from '../../domain/schema/plugin/backendRequirement';
import { timestampToDateOrNow } from './firestoreDate';
import { toDateValueOrNow } from '../utils/toDateValue';

/**
 * O registro de uma extensão instalada, o histórico das versões aplicadas e o estado das migrações,
 * do documento à entidade — os mesmos mapeadores no front e na instalação pelo servidor (#59).
 */

export const mapCodeTrust = (raw: unknown): ExtensionCodeTrust | null => {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.hash !== 'string' || d.hash === '') return null;
  return {
    hash: d.hash,
    trustedBy: (d.trustedBy as string | undefined) ?? '',
    trustedByName: (d.trustedByName as string | undefined) ?? '',
    trustedAt: toDateValueOrNow(d.trustedAt),
  };
};

export const mapBackendState = (raw: unknown): ExtensionBackendState | null => {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.fingerprint !== 'string' || d.fingerprint === '') return null;
  return {
    fingerprint: d.fingerprint,
    appliedAt: toDateValueOrNow(d.appliedAt),
    ...(typeof d.approvedHash === 'string'
      ? {
        approvedHash: d.approvedHash,
        approvedBy: typeof d.approvedBy === 'string' ? d.approvedBy : '',
        approvedAt: toDateValueOrNow(d.approvedAt),
      }
      : {}),
  };
};

export const mapBackendPending = (raw: unknown): ExtensionBackendPending | null => {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.fingerprint !== 'string' || !isBackendPendingReason(d.reason)) return null;
  const functions = Array.isArray(d.functions)
    ? d.functions.filter((name): name is string => typeof name === 'string')
    : [];
  return { fingerprint: d.fingerprint, reason: d.reason, functions, recordedAt: toDateValueOrNow(d.recordedAt) };
};

export const mapSeededLookupOptions =(raw: unknown): SeededLookupOptions | null => {
  if (!raw || typeof raw !== 'object') return null;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
    .map(([collection, keys]) => [collection, keys.filter((key): key is string => typeof key === 'string')] as const);
  return Object.fromEntries(entries);
};

export const mapInstalled = (id: string, tenantId: string, d: Record<string, unknown>): InstalledExtension => ({
  id,
  tenantId,
  active: Boolean(d.active),
  package: (d.package as MarketplacePlugin) ?? { manifest: { id, version: '0.0.0', kernel: '*', name: id }, summary: '', workflows: [] },
  source: (d.source as InstalledExtensionSource | undefined) ?? 'public',
  installedVersion: (d.installedVersion as string | undefined) ?? '0.0.0',
  authorId: (d.authorId as string | undefined) ?? '',
  authorName: (d.authorName as string | undefined) ?? '',
  authorPhotoURL: (d.authorPhotoURL as string | null | undefined) ?? null,
  installedBy: (d.installedBy as string | undefined) ?? '',
  codeTrust: mapCodeTrust(d.codeTrust),
  backendState: mapBackendState(d.backendState),
  backendPending: mapBackendPending(d.backendPending),
  seededLookupOptions: mapSeededLookupOptions(d.seededLookupOptions),
  installedAt: toDateValueOrNow(d.installedAt),
  updatedAt: toDateValueOrNow(d.updatedAt),
});

export const mapEntries = (raw: unknown): ExtensionHistoryEntry[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    .filter((entry) => typeof entry.revision === 'string' && entry.revision !== '')
    .map((entry) => ({
      revision: entry.revision as string,
      version: (entry.version as string | undefined) ?? '0.0.0',
      source: (entry.source as InstalledExtensionSource | undefined) ?? 'public',
      appliedAt: toDateValueOrNow(entry.appliedAt),
      appliedBy: (entry.appliedBy as string | undefined) ?? '',
      appliedByName: (entry.appliedByName as string | undefined) ?? '',
    }));
};

export const mapHistory = (id: string, tenantId: string, d: Record<string, unknown>): ExtensionHistory => ({
  pluginId: id,
  tenantId,
  entries: mapEntries(d.entries),
});

export const mapVersion = (revision: string, d: Record<string, unknown>): ExtensionHistoryVersion | null => {
  const pkg = d.package as MarketplacePlugin | undefined;
  if (!pkg || typeof pkg !== 'object') return null;
  return {
    revision,
    package: pkg,
    source: (d.source as InstalledExtensionSource | undefined) ?? 'public',
    version: (d.version as string | undefined) ?? pkg.manifest?.version ?? '0.0.0',
    authorId: (d.authorId as string | undefined) ?? '',
    authorName: (d.authorName as string | undefined) ?? '',
    authorPhotoURL: (d.authorPhotoURL as string | null | undefined) ?? null,
  };
};

export const mapApplied = (raw: unknown): AppliedMigration[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    .filter((entry) => typeof entry.id === 'string' && entry.id !== '')
    .map((entry) => ({
      id: entry.id as string,
      version: (entry.version as string | undefined) ?? '0.0.0',
      appliedAt: timestampToDateOrNow(entry.appliedAt),
      appliedBy: (entry.appliedBy as string | undefined) ?? '',
      rounds: typeof entry.rounds === 'number' ? entry.rounds : 0,
      changed: typeof entry.changed === 'number' ? entry.changed : 0,
    }));
};

export const mapFailure = (raw: unknown): MigrationFailure | null => {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.message !== 'string' || d.message === '') return null;
  return {
    migrationId: (d.migrationId as string | undefined) ?? '',
    message: d.message,
    messageParams: (d.messageParams as Record<string, string> | undefined) ?? undefined,
    at: timestampToDateOrNow(d.at),
  };
};

export const mapLock = (raw: unknown): MigrationLock | null => {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.runId !== 'string' || d.runId === '') return null;
  return { runId: d.runId, startedAt: timestampToDateOrNow(d.startedAt), by: (d.by as string | undefined) ?? '' };
};

export const mapState = (id: string, tenantId: string, d: Record<string, unknown>): ExtensionMigrationState => ({
  pluginId: id,
  tenantId,
  applied: mapApplied(d.applied),
  lastError: mapFailure(d.lastError),
  lock: mapLock(d.lock),
});

/** A extensão privada do escritório — montada aqui ou importada de um `.json`. */
export const mapTenantExtension = (id: string, tenantId: string, d: Record<string, unknown>): TenantExtension => {
  const pkg = (d.package as MarketplacePlugin) ?? { manifest: { id, version: '0.0.0', kernel: '*', name: id }, summary: '', workflows: [] };
  return {
  id,
  tenantId,
  active: Boolean(d.active),
  package: pkg,
  origin: isTenantExtensionOrigin(d.origin) ? d.origin : legacyOriginOf(pkg),
  createdBy: (d.createdBy as string | undefined) ?? '',
  createdByName: (d.createdByName as string | undefined) ?? undefined,
  createdByPhotoURL: (d.createdByPhotoURL as string | null | undefined) ?? null,
  createdAt: toDateValueOrNow(d.createdAt),
  updatedAt: toDateValueOrNow(d.updatedAt),
  };
};
