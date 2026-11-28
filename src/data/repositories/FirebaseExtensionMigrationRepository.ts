import {
  collection,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../../infrastructure/firebase/config';
import type { IExtensionMigrationRepository } from '../../domain/repositories/IExtensionMigrationRepository';
import type {
  AppliedMigration,
  ExtensionMigrationState,
  MigrationFailure,
} from '../../domain/entities/ExtensionMigration';
import { mapApplied, mapLock, mapState } from '../mappers/extensionMappers';


const migrationsRef = (tenantId: string) => collection(db, 'tenants', tenantId, 'extension_migrations');





/**
 * O histórico de migração das extensões do escritório. Um documento por extensão, id = `pluginId`.
 *
 * `recordApplied` é ACUMULATIVO por leitura-e-escrita dentro de transação, e não por `arrayUnion`:
 * duas execuções da mesma migração produziriam entradas com timestamps diferentes, que `arrayUnion`
 * trataria como itens distintos e o conjunto aplicado passaria a ter duplicatas. Aqui a identidade é
 * o `id` da migração, e regravar substitui.
 */
export class FirebaseExtensionMigrationRepository implements IExtensionMigrationRepository {
  subscribe(tenantId: string, onChange: (states: ExtensionMigrationState[]) => void): () => void {
    return onSnapshot(
      migrationsRef(tenantId),
      (snap) => onChange(snap.docs.map((entry) => mapState(entry.id, tenantId, entry.data()))),
      (error) => console.error('[ExtensionMigrationRepository] subscribe:', error.message),
    );
  }

  async get(tenantId: string, pluginId: string): Promise<ExtensionMigrationState | null> {
    const snap = await getDoc(doc(migrationsRef(tenantId), pluginId));
    return snap.exists() ? mapState(snap.id, tenantId, snap.data()) : null;
  }

  /**
   * Reserva a execução. Transacional porque é exatamente aqui que dois admins clicando ao mesmo tempo
   * se encontram: quem chega depois lê a reserva de quem chegou antes e desiste — a menos que a
   * reserva já tenha expirado, o que devolve a extensão a quem quiser tentar de novo.
   */
  async claim(
    tenantId: string,
    pluginId: string,
    runId: string,
    by: string,
    staleBefore: Date,
  ): Promise<boolean> {
    const ref = doc(migrationsRef(tenantId), pluginId);
    return runTransaction(db, async (transaction) => {
      const snap = await transaction.get(ref);
      const current = snap.exists() ? mapLock(snap.data().lock) : null;
      if (current && current.startedAt.getTime() >= staleBefore.getTime()) return false;
      transaction.set(
        ref,
        { pluginId, lock: { runId, startedAt: new Date(), by } },
        { merge: true },
      );
      return true;
    });
  }

  async release(tenantId: string, pluginId: string): Promise<void> {
    const ref = doc(migrationsRef(tenantId), pluginId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, { lock: deleteField() });
  }

  async recordApplied(tenantId: string, pluginId: string, applied: AppliedMigration[]): Promise<void> {
    if (applied.length === 0) return;
    const ref = doc(migrationsRef(tenantId), pluginId);
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(ref);
      const current = snap.exists() ? mapApplied(snap.data().applied) : [];
      const incoming = new Set(applied.map((entry) => entry.id));
      const next = [...current.filter((entry) => !incoming.has(entry.id)), ...applied];
      transaction.set(ref, { pluginId, applied: next }, { merge: true });
    });
  }

  async recordFailure(tenantId: string, pluginId: string, failure: MigrationFailure | null): Promise<void> {
    const ref = doc(migrationsRef(tenantId), pluginId);
    if (!failure) {
      const snap = await getDoc(ref);
      if (!snap.exists()) return;
      await updateDoc(ref, { lastError: deleteField() });
      return;
    }
    await setDoc(
      ref,
      {
        pluginId,
        lastError: {
          migrationId: failure.migrationId,
          message: failure.message,
          ...(failure.messageParams ? { messageParams: failure.messageParams } : {}),
          at: failure.at,
        },
      },
      { merge: true },
    );
  }
}
