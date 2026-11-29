import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { MarketplacePlugin } from '../../../domain/entities/MarketplacePlugin';
import type { LocalizedMessage } from '../../../domain/schema/i18n/localizedMessage';
import {
  DEFAULT_EXTENSIONS_ONBOARDING_DOC,
  EXTENSION_ONBOARDING_COLLECTION,
  defaultExtensionsOnboardingOf,
  onboardingLockHeld,
} from '../../../domain/schema/plugin/defaultExtensions';
import type { DefaultCatalogPackage, DefaultExtensionsInstallDeps } from '../../../domain/usecases/plugins/installDefaultExtension';

type OnboardingPort = DefaultExtensionsInstallDeps['onboarding'];

/**
 * A lista de extensões padrão do escritório novo, pelo lado de quem a instala (#59, fase 3). Toda
 * gravação é transação: a trava é o que impede dois passos de instalarem a mesma extensão, e ela só
 * protege se ler e gravar forem uma coisa só.
 */
export class AdminDefaultExtensionsOnboardingRepository implements OnboardingPort {
  constructor(
    private readonly db: Firestore,
    private readonly now: () => number = Date.now,
  ) {}

  private ref(tenantId: string) {
    return this.db.doc(`tenants/${tenantId}/${EXTENSION_ONBOARDING_COLLECTION}/${DEFAULT_EXTENSIONS_ONBOARDING_DOC}`);
  }

  async claim(tenantId: string, holder: string): Promise<string | null> {
    const ref = this.ref(tenantId);
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return null;
      const onboarding = defaultExtensionsOnboardingOf(snapshot.data());
      const next = onboarding.pending[0];
      const now = this.now();
      if (next === undefined || onboardingLockHeld(onboarding, now)) return null;
      transaction.update(ref, { installing: { id: next, holder, at: Timestamp.fromMillis(now) } });
      return next;
    });
  }

  async settle(tenantId: string, id: string, holder: string, failure: LocalizedMessage | null): Promise<void> {
    const ref = this.ref(tenantId);
    await this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return;
      const onboarding = defaultExtensionsOnboardingOf(snapshot.data());
      // A trava só sai se ainda for deste passo: o que tomou uma trava vencida segue com a dele.
      const ownLock = (snapshot.get('installing.holder') as unknown) === holder;
      transaction.update(ref, {
        pending: onboarding.pending.filter((pending) => pending !== id),
        ...(failure
          ? {
            failed: [...onboarding.failed.filter((failed) => failed !== id), id],
            // O mapa inteiro, e não `failures.<id>`: o id tem pontos, e num `update` o ponto é caminho.
            failures: { ...onboarding.failures, [id]: failure },
          }
          : {}),
        ...(ownLock ? { installing: FieldValue.delete() } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  }

  /**
   * Retoma a corrente parada: com pendente e sem trava viva, grava o documento — e a gravação é o que
   * dispara o passo. Devolve se há instalação em curso (ou retomada agora).
   */
  async resume(tenantId: string): Promise<boolean> {
    const ref = this.ref(tenantId);
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return false;
      const onboarding = defaultExtensionsOnboardingOf(snapshot.data());
      if (onboarding.pending.length === 0) return false;
      if (onboardingLockHeld(onboarding, this.now())) return true;
      transaction.update(ref, { installing: FieldValue.delete(), resumedAt: FieldValue.serverTimestamp() });
      return true;
    });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A versão atual do catálogo, só se aprovada — a marca de padrão aponta o id, nunca uma cópia. */
export const readDefaultCatalogPackage = async (db: Firestore, id: string): Promise<DefaultCatalogPackage | null> => {
  const snapshot = await db.collection('public_extensions').doc(id).get();
  if (!snapshot.exists) return null;
  const data = snapshot.data() ?? {};
  if (data.status !== 'approved' || !isRecord(data.package) || typeof data.version !== 'string') return null;
  return {
    package: data.package as unknown as MarketplacePlugin,
    version: data.version,
    publishedBy: typeof data.publishedBy === 'string' ? data.publishedBy : '',
    ownerName: typeof data.ownerName === 'string' ? data.ownerName : '',
    ownerPhotoURL: typeof data.ownerPhotoURL === 'string' ? data.ownerPhotoURL : null,
  };
};
