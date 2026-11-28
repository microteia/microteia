import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { InstalledExtension } from '../../../domain/entities/InstalledExtension';
import type { ExtensionHistory, ExtensionHistoryEntry, ExtensionHistoryVersion } from '../../../domain/entities/ExtensionHistory';
import type { AppliedMigration, ExtensionMigrationState, MigrationFailure } from '../../../domain/entities/ExtensionMigration';
import type { InstallExtensionDeps } from '../../../domain/usecases/plugins/installExtension';
import type { PrivateSourcePort } from '../../../domain/usecases/plugins/installExtensionBatch';
import type { TenantExtension } from '../../../domain/entities/TenantExtension';
import type { MigrationRunnerDeps } from '../../../domain/usecases/plugins/runPluginMigrations';
import { historyHasRevision, pruneHistory } from '../../../domain/usecases/plugins/extensionHistory';
import { pruneUndefined } from '../../utils/pruneUndefined';
import { mapApplied, mapHistory, mapInstalled, mapLock, mapState, mapTenantExtension } from '../../mappers/extensionMappers';

type InstalledPort = InstallExtensionDeps['installed'];
type HistoryPort = InstallExtensionDeps['history'];
type MigrationPort = MigrationRunnerDeps['repository'];

/**
 * O registro da extensão instalada, o histórico das versões aplicadas e o estado das migrações, pelo
 * Admin SDK — os mesmos documentos que os repositórios do front gravavam quando a instalação morava na
 * tela (#59). Os mapeadores são compartilhados; o que muda é só o SDK.
 */

export class AdminInstalledExtensionRepository implements InstalledPort {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/installed_extensions`);
  }

  async list(tenantId: string): Promise<InstalledExtension[]> {
    const snap = await this.ref(tenantId).get();
    return snap.docs.map((s) => mapInstalled(s.id, tenantId, s.data()));
  }

  async upsert(tenantId: string, extension: InstalledExtension): Promise<void> {
    await this.ref(tenantId).doc(extension.id).set({
      active: extension.active,
      package: pruneUndefined(extension.package),
      source: extension.source,
      installedVersion: extension.installedVersion,
      authorId: extension.authorId,
      authorName: extension.authorName,
      authorPhotoURL: extension.authorPhotoURL ?? null,
      installedBy: extension.installedBy,
      codeTrust: extension.codeTrust
        ? { ...extension.codeTrust, trustedAt: Timestamp.fromDate(extension.codeTrust.trustedAt) }
        : null,
      backendState: extension.backendState
        ? {
          fingerprint: extension.backendState.fingerprint,
          appliedAt: Timestamp.fromDate(extension.backendState.appliedAt),
          ...(extension.backendState.approvedHash !== undefined
            ? {
              approvedHash: extension.backendState.approvedHash,
              approvedBy: extension.backendState.approvedBy ?? '',
              approvedAt: Timestamp.fromDate(extension.backendState.approvedAt ?? extension.backendState.appliedAt),
            }
            : {}),
        }
        : null,
      backendPending: extension.backendPending
        ? { ...extension.backendPending, recordedAt: Timestamp.fromDate(extension.backendPending.recordedAt) }
        : null,
      seededLookupOptions: extension.seededLookupOptions ?? null,
      installedAt: Timestamp.fromDate(extension.installedAt),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

const rawEntry = (entry: ExtensionHistoryEntry): Record<string, unknown> => ({
  revision: entry.revision,
  version: entry.version,
  source: entry.source,
  appliedAt: Timestamp.fromDate(entry.appliedAt),
  appliedBy: entry.appliedBy,
  appliedByName: entry.appliedByName,
});

export class AdminExtensionHistoryRepository implements HistoryPort {
  constructor(private readonly db: Firestore) {}

  async record(tenantId: string, pluginId: string, entry: ExtensionHistoryEntry, version: ExtensionHistoryVersion): Promise<void> {
    const indexRef = this.db.doc(`tenants/${tenantId}/extension_history/${pluginId}`);
    const versions = indexRef.collection('versions');
    await this.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(indexRef);
      const current: ExtensionHistory = snap.exists
        ? mapHistory(pluginId, tenantId, snap.data() as Record<string, unknown>)
        : { pluginId, tenantId, entries: [] };
      if (historyHasRevision(current, entry.revision)) return;
      const pruned = pruneHistory([entry, ...current.entries]);
      transaction.set(indexRef, { pluginId, entries: pruned.entries.map(rawEntry) });
      transaction.set(versions.doc(entry.revision), {
        revision: entry.revision,
        package: pruneUndefined(version.package),
        source: version.source,
        version: version.version,
        authorId: version.authorId,
        authorName: version.authorName,
        authorPhotoURL: version.authorPhotoURL ?? null,
      });
      for (const gone of pruned.dropped) transaction.delete(versions.doc(gone.revision));
    });
  }
}

export class AdminExtensionMigrationRepository implements MigrationPort {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string, pluginId: string) {
    return this.db.doc(`tenants/${tenantId}/extension_migrations/${pluginId}`);
  }

  async get(tenantId: string, pluginId: string): Promise<ExtensionMigrationState | null> {
    const snap = await this.ref(tenantId, pluginId).get();
    return snap.exists ? mapState(snap.id, tenantId, snap.data() as Record<string, unknown>) : null;
  }

  async claim(tenantId: string, pluginId: string, runId: string, by: string, staleBefore: Date): Promise<boolean> {
    const ref = this.ref(tenantId, pluginId);
    return this.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(ref);
      const current = snap.exists ? mapLock(snap.data()?.lock) : null;
      if (current && current.startedAt.getTime() >= staleBefore.getTime()) return false;
      transaction.set(ref, { pluginId, lock: { runId, startedAt: new Date(), by } }, { merge: true });
      return true;
    });
  }

  async release(tenantId: string, pluginId: string): Promise<void> {
    const ref = this.ref(tenantId, pluginId);
    if (!(await ref.get()).exists) return;
    await ref.update({ lock: FieldValue.delete() });
  }

  async recordApplied(tenantId: string, pluginId: string, applied: AppliedMigration[]): Promise<void> {
    if (applied.length === 0) return;
    const ref = this.ref(tenantId, pluginId);
    await this.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(ref);
      const current = snap.exists ? mapApplied(snap.data()?.applied) : [];
      const incoming = new Set(applied.map((entry) => entry.id));
      transaction.set(ref, { pluginId, applied: [...current.filter((entry) => !incoming.has(entry.id)), ...applied] }, { merge: true });
    });
  }

  async recordFailure(tenantId: string, pluginId: string, failure: MigrationFailure | null): Promise<void> {
    const ref = this.ref(tenantId, pluginId);
    if (!failure) {
      if (!(await ref.get()).exists) return;
      await ref.update({ lastError: FieldValue.delete() });
      return;
    }
    await ref.set({
      pluginId,
      lastError: {
        migrationId: failure.migrationId,
        message: failure.message,
        ...(failure.messageParams ? { messageParams: failure.messageParams } : {}),
        at: failure.at,
      },
    }, { merge: true });
  }
}

/** A fonte privada do escritório, como a importação da tela a grava (`tenants/{id}/extensions`). */
export class AdminPrivateSourceRepository implements PrivateSourcePort {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string, id: string) {
    return this.db.doc(`tenants/${tenantId}/extensions/${id}`);
  }

  async get(tenantId: string, id: string): Promise<TenantExtension | null> {
    const snap = await this.ref(tenantId, id).get();
    return snap.exists ? mapTenantExtension(snap.id, tenantId, snap.data() as Record<string, unknown>) : null;
  }

  async upsert(tenantId: string, extension: TenantExtension): Promise<void> {
    await this.ref(tenantId, extension.id).set({
      active: extension.active,
      package: pruneUndefined(extension.package),
      origin: extension.origin,
      createdBy: extension.createdBy,
      createdByName: extension.createdByName ?? null,
      createdByPhotoURL: extension.createdByPhotoURL ?? null,
      createdAt: Timestamp.fromDate(extension.createdAt),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}
