import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../infrastructure/firebase/config';
import type { IExtensionOnboardingRepository } from '../../domain/repositories/IExtensionOnboardingRepository';
import {
  DEFAULT_EXTENSIONS_ONBOARDING_DOC,
  EXTENSION_ONBOARDING_COLLECTION,
  defaultExtensionsOnboardingOf,
  type DefaultExtensionsOnboarding,
} from '../../domain/schema/plugin/defaultExtensions';

const onboardingRef = (tenantId: string) =>
  doc(db, 'tenants', tenantId, EXTENSION_ONBOARDING_COLLECTION, DEFAULT_EXTENSIONS_ONBOARDING_DOC);

export class FirebaseExtensionOnboardingRepository implements IExtensionOnboardingRepository {
  subscribe(
    tenantId: string,
    onChange: (onboarding: DefaultExtensionsOnboarding | null) => void,
    onError: (error: Error) => void,
  ): () => void {
    return onSnapshot(
      onboardingRef(tenantId),
      (snap) => onChange(snap.exists() ? defaultExtensionsOnboardingOf(snap.data()) : null),
      onError,
    );
  }

  /** A callable guarda o nome de quando abria a janela do plano (#28); hoje ela só retoma. */
  async resume(tenantId: string): Promise<void> {
    await httpsCallable<{ tenantId: string }, { running: boolean }>(functions, 'startDefaultExtensionsOnboarding')({ tenantId });
  }
}
