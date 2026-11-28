import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  updateDoc,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../infrastructure/firebase/config';
import { publicExtensionFromDoc } from './publicExtensionMapping';
import { DependencyRangeRefusal } from '../../domain/usecases/plugins/crossExtensionRefs';
import type {
  IPublicExtensionRepository,
  PublishExtensionOptions,
  PublishExtensionOutcome,
} from '../../domain/repositories/IPublicExtensionRepository';
import type { PublicExtension, PublicExtensionStatus } from '../../domain/entities/PublicExtension';
import { consentIssuesOf } from '../utils/consentIssues';

const publicRef = () => collection(db, 'public_extensions');

export class FirebasePublicExtensionRepository implements IPublicExtensionRepository {
  subscribe(onChange: (items: PublicExtension[]) => void): () => void {
    return onSnapshot(
      publicRef(),
      (snap) => onChange(snap.docs.map((s) => publicExtensionFromDoc(s.id, s.data()))),
      (error) => console.error('[PublicExtensionRepository] subscribe:', error.message),
    );
  }

  async publish(tenantId: string, pluginId: string, options?: PublishExtensionOptions): Promise<PublishExtensionOutcome> {
    const call = httpsCallable<
      { tenantId: string; pluginId: string; acceptDependentRanges: boolean },
      PublishExtensionOutcome
    >(functions, 'publishExtension');
    try {
      return (await call({ tenantId, pluginId, acceptDependentRanges: options?.acceptDependentRanges === true })).data;
    } catch (error) {
      const issues = consentIssuesOf(error);
      if (issues) throw new DependencyRangeRefusal(issues);
      throw error;
    }
  }

  async setStatus(domain: string, status: PublicExtensionStatus): Promise<void> {
    await updateDoc(doc(publicRef(), domain), { status });
  }

  async delete(domain: string): Promise<void> {
    await deleteDoc(doc(publicRef(), domain));
  }
}
