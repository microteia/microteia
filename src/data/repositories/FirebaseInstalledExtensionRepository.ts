import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../infrastructure/firebase/config';
import { DependencyRangeRefusal } from '../../domain/usecases/plugins/crossExtensionRefs';
import { INSTALL_EXTENSION_TIMEOUT_SECONDS, type InstallExtensionInput, type InstallOptions } from '../../domain/usecases/plugins/installExtension';
import { LocalizedError, errorParamsOf } from '../../domain/errors/LocalizedError';
import { consentIssuesOf } from '../utils/consentIssues';
import { pruneUndefined } from '../utils/pruneUndefined';
import type { IInstalledExtensionRepository } from '../../domain/repositories/IInstalledExtensionRepository';
import type {
  ExtensionCodeTrust,
  InstalledExtension,
} from '../../domain/entities/InstalledExtension';
import { mapInstalled } from '../mappers/extensionMappers';


/**
 * O `backendState` é escrito pelo Microteia Console, pela REST do Firestore — então `appliedAt` chega
 * como string ISO, e não como `Timestamp`.
 *
 * A conversão é `toDateValueOrNow`, e não um `toDate` local, porque o local NÃO tratava esse caso: o
 * cast `(v as Date)` deixava a string passar inteira, com o tipo de `Date` e nenhum dos métodos dela.
 * Nada acusava na leitura — o erro só aparecia na gravação seguinte, no `Timestamp.fromDate` do
 * `upsert`, como `t.getTime is not a function`, sem dizer o campo nem quem o havia gravado. Era
 * preciso ter provisionado o backend uma vez para conseguir reproduzir.
 */

/** Gravado pelo Console, pela REST: o mesmo cuidado de `mapBackendState` com a data. */


const installedRef = (tenantId: string) => collection(db, 'tenants', tenantId, 'installed_extensions');


export class FirebaseInstalledExtensionRepository implements IInstalledExtensionRepository {
  subscribe(tenantId: string, onChange: (items: InstalledExtension[]) => void): () => void {
    return onSnapshot(
      installedRef(tenantId),
      (snap) => onChange(snap.docs.map((s) => mapInstalled(s.id, tenantId, s.data()))),
      (error) => console.error('[InstalledExtensionRepository] subscribe:', error.message),
    );
  }

  async upsert(tenantId: string, extension: InstalledExtension): Promise<void> {
    // Só o pacote passa por pruneUndefined; os carimbos do Firestore ficam de fora (pruneUndefined
    // percorreria o sentinel e gravaria um mapa no lugar da data). `setDoc` cria ou sobrescreve.
    await setDoc(doc(installedRef(tenantId), extension.id), {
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
      // Preservado, não recalculado: quem carimba é o Console, e uma reinstalação não pode apagar o
      // que já foi aplicado no projeto. Quando o exigido muda, é o FINGERPRINT que deixa de bater —
      // não há nada a zerar aqui.
      backendState: extension.backendState
        ? {
          fingerprint: extension.backendState.fingerprint,
          appliedAt: Timestamp.fromDate(extension.backendState.appliedAt),
          // A aprovação viaja junto: perdê-la numa atualização pela tela faria o Console perguntar de
          // novo por um código que o projeto já roda.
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
      updatedAt: serverTimestamp(),
    });
  }

  async install(tenantId: string, input: InstallExtensionInput, options?: InstallOptions): Promise<void> {
    const call = httpsCallable<
      { tenantId: string; input: InstallExtensionInput; acceptDependencyRanges: boolean },
      { id: string; version: string }
    >(functions, 'installExtension', { timeout: (INSTALL_EXTENSION_TIMEOUT_SECONDS + 10) * 1000 });
    try {
      await call({ tenantId, input, acceptDependencyRanges: options?.acceptDependencyRanges === true });
    } catch (error) {
      const issues = consentIssuesOf(error);
      if (issues) throw new DependencyRangeRefusal(issues);
      // A tela sempre recebeu a recusa como `LocalizedError`: a referência é a mensagem do erro da
      // callable, e os parâmetros dela vêm em `details`.
      const message = error instanceof Error ? error.message : '';
      if (message.startsWith('@')) throw new LocalizedError(message, errorParamsOf(error));
      throw error;
    }
  }

  async setActive(tenantId: string, id: string, active: boolean): Promise<void> {
    await updateDoc(doc(installedRef(tenantId), id), { active, updatedAt: serverTimestamp() });
  }

  async setCodeTrust(tenantId: string, id: string, trust: ExtensionCodeTrust | null): Promise<void> {
    await updateDoc(doc(installedRef(tenantId), id), {
      codeTrust: trust ? { ...trust, trustedAt: Timestamp.fromDate(trust.trustedAt) } : null,
      updatedAt: serverTimestamp(),
    });
  }

  async delete(tenantId: string, id: string): Promise<void> {
    await deleteDoc(doc(installedRef(tenantId), id));
  }
}
